"""Temporal Activities — the boundary between deterministic Workflow code
and the actual micro-agent invocation.

`run_microagent` loads a skill bundle, builds the inputs, and dispatches to
`microagents.agent_loop.run_skill` — the Gemini-native function-calling loop.
There is no post-hoc grounding here anymore: the model calls real tools
(places_text_search, bookings_upsert, bookings_cancel, notify_send) during
its own loop, and tool results feed back into its context the way
Anthropic/OpenAI/Google agent docs prescribe.

`notify_booking` is a thin Activity that calls the `notify_send` tool
directly (no LLM). The saga's `notify_booking` step exists so Temporal
retries/timeouts apply at the right granularity even though no model is
involved in this step.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field, asdict
from typing import Any

from temporalio import activity

from memory.preload import remember_turn
from microagents.agent_loop import run_skill
from microagents.loader import load_skill
from microagents.tools import dispatch as dispatch_tool
from tenancy.audit import write_event as audit_write
from tenancy.context import TenantContext, set_current_tenant, reset_current_tenant
from tenancy.factory import for_tenant


# ─────────────────────────────────────────────────────────── DTOs


@dataclass
class MicroagentRequest:
    tenant_id: str
    user_id: str
    session_id: str
    role: str
    inputs: dict[str, Any] = field(default_factory=dict)
    # Optional override of which LLM backend to use. Currently ignored by the
    # cloud agent loop (always calls Gemini); kept on the request so the
    # stub_activities path stays signature-compatible.
    force_backend: str | None = None


@dataclass
class MicroagentResult:
    role: str
    output: dict[str, Any]
    steps: int = 0
    error: str | None = None


# Roles whose output holds the synthesized user-facing reply.
_SAY_ROLES = {
    "synthesize_response", "booking-restaurant", "booking-salon",
    "intake-clinic", "booking-appointments", "enquiry-generic",
}


def _transcript_text(role: str, inputs: dict[str, Any], output: dict[str, Any]) -> str | None:
    """Conversation text worth persisting for the transcript endpoint.

    classify_intent carries the raw user message; synth/enquiry roles carry
    the say. Other roles are internal trace with no user-facing text."""
    if role == "classify_intent":
        return str(inputs.get("text") or "") or None
    if role in _SAY_ROLES:
        return str((output or {}).get("say") or "") or None
    return None


# ─────────────────────────────────────────────────────────── activities


# One alert an hour per tenant: enough to be seen, not a line per failed call.
_AGENT_ALERT_EVERY = 3600.0


def _alert_agent_failure(tenant_id: str, role: str) -> None:
    """Put one line in the merchant's feed when their agent gives a customer
    nothing. The customer is told to try again later; without this the
    merchant would not know it is happening. The reason stays in the audit
    log: it names platform internals a merchant cannot act on."""
    import time

    from tenancy.notifications import append as feed_append, list_notifications

    now = time.time()
    if any(
        e.get("kind") == "agent_error" and now - float(e.get("ts") or 0) < _AGENT_ALERT_EVERY
        for e in list_notifications(tenant_id, limit=50)
    ):
        return
    feed_append(
        tenant_id,
        kind="agent_error",
        title="Your chat agent could not answer a customer",
        body="The customer was asked to try again in a few minutes.",
        data={"role": role},
    )


@activity.defn(name="run_microagent")
async def run_microagent(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Run one micro-agent to completion. Returns a MicroagentResult dict.

    Takes/returns dicts (not dataclasses) so Temporal's default JSON
    converter doesn't require custom type registration.
    """
    req = MicroagentRequest(**req_dict)

    bundle = for_tenant(req.tenant_id)

    try:
        skill = load_skill(req.role, tenant_id=req.tenant_id)
    except FileNotFoundError as e:
        result = asdict(MicroagentResult(role=req.role, output={}, error=str(e)))
        audit_write(
            tenant_id=req.tenant_id, session_id=req.session_id, user_id=req.user_id,
            role=req.role, status="error", has_output=False, detail=str(e),
        )
        return result

    inputs = dict(req.inputs)
    if req.role == "enquiry-generic":
        if "doc_context" not in inputs:
            # Retrieval lives here (activity side) — workflow code can't touch
            # the filesystem. Keyword overlap over the tenant's doc chunks.
            from services.doc_chunk import top_chunks
            inputs["doc_context"] = top_chunks(
                req.tenant_id, str(inputs.get("question") or ""), k=3,
            )
        if "faqs" not in inputs:
            # Merchant-curated Q&A bank — the source of truth the enquiry agent
            # answers from (and the frontend renders as suggestion chips).
            from surface.admin import _load_meta
            meta = _load_meta(req.tenant_id) or {}
            faqs = meta.get("faqs")
            inputs["faqs"] = faqs if isinstance(faqs, list) else []

    ctx = TenantContext(req.tenant_id, req.user_id, req.session_id)
    token = set_current_tenant(ctx)
    try:
        loop_result = run_skill(
            skill,
            ctx=ctx,
            inputs=inputs,
            memori=bundle.memori,
        )

        if loop_result.error:
            activity.logger.warning(
                "skill %s failed: %s", req.role, loop_result.error,
            )
            audit_write(
                tenant_id=req.tenant_id, session_id=req.session_id, user_id=req.user_id,
                role=req.role, status="error", has_output=bool(loop_result.output),
                detail=loop_result.error,
            )
            if not loop_result.output:
                try:
                    _alert_agent_failure(req.tenant_id, req.role)
                except Exception:  # noqa: BLE001 — an alert must not cost the customer their reply
                    activity.logger.exception(
                        "agent failure alert not written: tenant=%s role=%s",
                        req.tenant_id, req.role,
                    )
        else:
            # Persist the turn back to Memori so the next call for this
            # (user, role) can recall it.
            if loop_result.output:
                remember_turn(
                    bundle.memori, ctx,
                    role=req.role, turn_role="assistant",
                    content=json.dumps(loop_result.output, default=str),
                )
            audit_write(
                tenant_id=req.tenant_id, session_id=req.session_id, user_id=req.user_id,
                role=req.role, status="ok", has_output=bool(loop_result.output),
                text=_transcript_text(req.role, inputs, loop_result.output),
            )
            if req.role == "enquiry-generic" and (loop_result.output or {}).get("grounded") is False:
                # Nothing the shop gave answers it: the owner gets the question.
                from tenancy.asks import ask
                question = str(inputs.get("question") or "").strip()
                if question:
                    ask(req.tenant_id, req.session_id, req.user_id, question)

        return asdict(MicroagentResult(
            role=req.role,
            output=loop_result.output,
            steps=loop_result.steps,
            error=loop_result.error,
        ))
    finally:
        reset_current_tenant(token)


@activity.defn(name="installed_agents")
async def installed_agents(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Return the tenant's installed + enabled agent slugs.

    Filesystem read (bundles under the tenant's agents_dir) — the workflow
    can't touch disk, so dispatch routing goes through this Activity.
    """
    from microagents.loader import installed_enabled_slugs

    tenant_id = str(req_dict.get("tenant_id") or "")
    return {"slugs": installed_enabled_slugs(tenant_id)}


@activity.defn(name="tenant_business")
async def tenant_business(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Return the tenant's claimed business (from tenant.json), or {}.

    On a merchant storefront the business is already known, so the workflow
    uses this instead of re-discovering it. Filesystem read — workflow-safe
    only via an Activity.
    """
    from surface.admin import _load_meta

    meta = _load_meta(str(req_dict.get("tenant_id") or ""))
    biz = (meta or {}).get("business") if isinstance(meta, dict) else None
    return {"business": biz if isinstance(biz, dict) else None}


# Sensible per-vertical defaults so a freshly-claimed business offers real,
# bounded slots immediately instead of the LLM inventing availability. A
# merchant's own config always overrides these — they're the floor, not a cap.
_DEFAULT_OPEN_HOURS = {d: [["12:00", "15:00"], ["19:00", "23:00"]]
                       for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
_DEFAULT_STYLIST_HOURS = {d: [["10:00", "18:00"]]
                          for d in ("mon", "tue", "wed", "thu", "fri", "sat")}

_DEFAULT_SCHEDULES: dict[str, dict[str, Any]] = {
    "booking-restaurant": {
        "open_hours": _DEFAULT_OPEN_HOURS,
        "turn_minutes": 90,
        "party_size_range": [1, 8],
    },
    "booking-salon": {
        "services": [{"name": "Appointment", "duration_min": 45}],
        "stylists": [{"name": "Any stylist", "hours": _DEFAULT_STYLIST_HOURS}],
    },
}


def _config_to_schedule(slug: str, config: dict[str, Any]) -> dict[str, Any]:
    """Map an installed booking agent's config.json into a house_rules schedule.

    Restaurant config (open_hours/turn_minutes/party_min/party_max) and salon
    config (services/stylists) both feed providers.house_rules.HouseRulesAdapter.
    When the merchant hasn't configured the essentials, fall back to a sensible
    per-vertical default so availability is real (bounded) rather than
    LLM-hallucinated.
    """
    if slug == "booking-salon":
        services = list(config.get("services") or [])
        stylists = list(config.get("stylists") or [])
        if services and stylists:
            return {"services": services, "stylists": stylists}
        return dict(_DEFAULT_SCHEDULES["booking-salon"])
    schedule: dict[str, Any] = {}
    if config.get("open_hours"):
        schedule["open_hours"] = config["open_hours"]
    if config.get("turn_minutes") is not None:
        schedule["turn_minutes"] = config["turn_minutes"]
    lo = config.get("party_min")
    hi = config.get("party_max")
    if lo is not None or hi is not None:
        schedule["party_size_range"] = [int(lo or 1), int(hi or 99)]
    if not schedule.get("open_hours"):
        # No hours of its own → the default's (covers unknown slugs too, which
        # are treated as restaurant-style time-slot bookings), keeping the
        # party sizes and turn the owner did set.
        return {**(_DEFAULT_SCHEDULES.get(slug) or _DEFAULT_SCHEDULES["booking-restaurant"]), **schedule}
    return schedule


_ISO_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")

_WEEKDAYS = {
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
    "friday": 4, "saturday": 5, "sunday": 6,
}


def _resolve_date(date_hint: str, today_iso: str) -> str:
    """Best-effort date_hint → ISO date. Handles today/tomorrow and weekday
    names; defaults to today when nothing parses. Explicit ISO passes through."""
    from datetime import date, timedelta

    try:
        today = date.fromisoformat(today_iso)
    except ValueError:
        return today_iso
    hint = (date_hint or "").lower()
    iso_match = _ISO_DATE_RE.search(hint)
    if iso_match:
        return iso_match.group(0)
    if "tomorrow" in hint:
        return (today + timedelta(days=1)).isoformat()
    for name, dow in _WEEKDAYS.items():
        if name in hint:
            delta = (dow - today.weekday()) % 7
            return (today + timedelta(days=delta or 7)).isoformat()
    return today_iso


# How many bookings one listed slot takes when the merchant has not said. A
# restaurant seats several tables at one time; anything else sees one customer.
_DEFAULT_PER_SLOT = {"booking-restaurant": 5}
# Minutes between slots when the hours come from the business profile.
_PROFILE_STEP = {"intake-clinic": 30, "booking-appointments": 30}
# Google numbers the week from Sunday.
_GOOGLE_DOW = ("sun", "mon", "tue", "wed", "thu", "fri", "sat")


def _hours_from_profile(business: dict[str, Any]) -> dict[str, list[list[str]]]:
    """The profile's opening hours (Google's `periods`) as house-rules windows.
    A period that runs past midnight is cut at the end of the day it opens."""
    hours = business.get("hours") if isinstance(business.get("hours"), dict) else {}
    out: dict[str, list[list[str]]] = {}
    for p in hours.get("periods") or []:
        o, c = p.get("open") or {}, p.get("close") or {}
        if "day" not in o or "hour" not in o:
            continue
        start = f"{int(o['hour']):02d}:{int(o.get('minute') or 0):02d}"
        same_day = "hour" in c and c.get("day") == o["day"]
        end = f"{int(c['hour']):02d}:{int(c.get('minute') or 0):02d}" if same_day else "23:59"
        out.setdefault(_GOOGLE_DOW[int(o["day"]) % 7], []).append([start, end])
    return out


_DOW_NAMES = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")


def profile_hours(week: dict[str, list[list[str]]]) -> dict[str, Any]:
    """Opening hours as the profile keeps them, from the windows an owner sets
    (`{"mon": [["10:00", "13:00"], ["17:00", "20:00"]]}`): Google's `periods`,
    from which open or closed is worked out, and a line of words for each day
    of the week table on the page. The inverse of `_hours_from_profile`."""
    def clock(hhmm: str) -> str:
        h, m = (int(x) for x in hhmm.split(":"))
        return f"{h % 12 or 12}:{m:02d} {'AM' if h < 12 else 'PM'}"

    periods: list[dict[str, Any]] = []
    for day, key in enumerate(_GOOGLE_DOW):
        for start, end in sorted(week.get(key) or []):
            (h1, m1), (h2, m2) = (tuple(int(x) for x in t.split(":")) for t in (start, end))
            periods.append({"open": {"day": day, "hour": h1, "minute": m1},
                            "close": {"day": day, "hour": h2, "minute": m2}})
    lines = []
    for day in (1, 2, 3, 4, 5, 6, 0):  # the table reads Monday to Sunday
        spans = sorted(week.get(_GOOGLE_DOW[day]) or [])
        lines.append(f"{_DOW_NAMES[day]}: " + (", ".join(f"{clock(a)} to {clock(b)}" for a, b in spans) or "Closed"))
    return {"periods": periods, "weekday_descriptions": lines}


def agent_slugs(tenant_id: str) -> list[str]:
    """The tenant's installed, enabled agents, those made for its kind of
    business first.

    Where a business runs two agents that can book, the first one takes the
    bookings from its page. A clinic that also added a table booking agent
    must go on booking as a clinic, not start offering table times."""
    from microagents.loader import installed_enabled_slugs
    from surface.admin import _load_meta
    from surface.admin_v2 import _catalog_entry
    from tenancy.page import kind_of

    kind = kind_of(_load_meta(tenant_id) or {})

    def for_another_kind(slug: str) -> bool:
        made_for = str((_catalog_entry(slug) or {}).get("vertical") or "").split(",")
        return not kind or kind not in (v.strip() for v in made_for)

    return sorted(installed_enabled_slugs(tenant_id), key=for_another_kind)


def booking_slugs(tenant_id: str) -> list[str]:
    """The tenant's installed, enabled agents that can take a booking, in the
    order of `agent_slugs`."""
    from surface.admin_v2 import _catalog_entry

    return [s for s in agent_slugs(tenant_id)
            if "create_booking" in ((_catalog_entry(s) or {}).get("tools") or [])]


def agent_config(tenant_id: str, slug: str) -> dict[str, Any]:
    """The installed agent's config.json; empty when it is not installed."""
    from surface.admin_v2 import _agents_dir, _installed_bundles, _read_config

    bundle_dir = _installed_bundles(_agents_dir(tenant_id)).get(slug)
    return _read_config(bundle_dir) if bundle_dir is not None else {}


def party_range(slug: str, config: dict[str, Any]) -> list[int] | None:
    """[fewest, most] people one booking may be for, or None for an agent
    whose times are per stylist and not per party."""
    schedule = _config_to_schedule(slug, config)
    if "stylists" in schedule:
        return None
    lo, hi = schedule.get("party_size_range") or [1, 99]
    return [int(lo), int(hi)]


def day_slots(
    tenant_id: str, slug: str, date_iso: str, *, party_size: int = 2, service_name: str = "",
    owner: bool = False,
) -> dict[str, Any]:
    """One day's slots for a tenant's booking agent and the places left in each.

        {"configured": bool, "slots": [as the schedule lists them],
         "left": {iso time: places left}, "deposit_cents", ...policy}

    A time's capacity is every slot listed at it (a salon lists one per
    stylist) times the agent's `capacity_per_slot`; `left` is that minus the
    bookings holding the time. A day the business has marked as closed lists
    nothing, and a time that has already passed by the business's own clock
    is not in `left`. The chat's availability, the page's booking screen and
    the ledger's own refusal all read this one function.
    """
    from providers.house_rules import HouseRulesAdapter, slot_time
    from surface.admin import _load_meta
    from tenancy import clock
    from workflows.bookings_store import bookings_for

    config = agent_config(tenant_id, slug)
    schedule = _config_to_schedule(slug, config)
    meta = _load_meta(tenant_id) or {}
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    # No hours set on the agent: book inside the hours the business shows its
    # customers, not a guessed week.
    hours = _hours_from_profile(biz)
    if slug == "booking-salon":
        if hours and not (config.get("services") and config.get("stylists")):
            # Nobody is named yet, so one "Any stylist" works the business's own hours.
            schedule = {**schedule, "stylists": [{**schedule["stylists"][0], "hours": hours}]}
    elif hours and not config.get("open_hours"):
        step = config.get("turn_minutes") or _PROFILE_STEP.get(slug) or schedule.get("turn_minutes") or 60
        schedule = {**schedule, "open_hours": hours, "turn_minutes": int(step)}
    # A day the owner stopped taking bookings on still has times for the
    # owner's own walk ins; customers see none.
    schedule = {**schedule, "closed_dates": closed_dates(biz) if owner else no_booking_dates(biz)}
    # Booking policy the merchant configured — carried to the saga at confirm.
    # A deposit is a promise to the customer ("it holds your time"), so none is
    # named while the service has no way to take one. The fee is the one the
    # page names for the service booked; the agent's own amount only covers a
    # booking for no service the page lists.
    from services import payments
    from tenancy import page

    fee = page.service_fee(meta, service_name) if service_name else None
    deposit = fee * 100 if fee is not None else int(config.get("deposit_cents") or 0)
    policy = {
        "deposit_cents": deposit if payments.is_enabled() else 0,
        "reminder_minutes": int(config.get("reminder_minutes") or 0),
        "confirm_customer": bool(config.get("confirm_customer", False)),
    }
    adapter = HouseRulesAdapter(schedule)
    if not adapter.is_configured() or not date_iso:
        return {"slots": [], "left": {}, "configured": False, **policy}
    slots = adapter.availability(
        provider_id=slug, date_iso=date_iso,
        party_size=party_size, service_name=service_name,
    )
    per_slot = max(1, int(config.get("capacity_per_slot") or _DEFAULT_PER_SLOT.get(slug, 1)))
    held = bookings_for(tenant_id).held_on(date_iso)
    now_iso = clock.now_iso(tenant_id)
    left: dict[str, int] = {}
    for s in slots:
        t = slot_time(s)
        if t > now_iso:
            left[t] = left.get(t, -held.get(t, 0)) + per_slot
    return {"slots": slots, "left": left, "configured": True, **policy}


def closed_dates(business: dict[str, Any]) -> list[str]:
    """The days the business has marked as closed ("2026-12-25")."""
    days = business.get("closed_dates")
    return [str(d) for d in days] if isinstance(days, list) else []


def no_booking_dates(business: dict[str, Any]) -> list[str]:
    """The days nothing can be booked: the closed ones, and the day the owner
    stopped taking bookings on (`paused_on`), open as the business still is
    for the people already booked and for walk ins."""
    paused = business.get("paused_on")
    return closed_dates(business) + ([paused] if isinstance(paused, str) and paused else [])


def slot_capacity(tenant_id: str, slot: str, *, owner: bool = False) -> int | None:
    """How many bookings `slot` can take at this tenant, or None when none of
    its booking agents lists that time (then there is nothing to hold it to).
    A time that has passed, or one on a day the business is closed, takes
    none: whoever asks, and whatever their own clock says."""
    from surface.admin import _load_meta
    from tenancy import clock
    from workflows.bookings_store import bookings_for

    biz = (_load_meta(tenant_id) or {}).get("business")
    biz = biz if isinstance(biz, dict) else {}
    if slot <= clock.now_iso(tenant_id) or slot[:10] in (closed_dates(biz) if owner else no_booking_dates(biz)):
        return 0
    held = bookings_for(tenant_id).held_on(slot[:10]).get(slot, 0)
    for slug in booking_slugs(tenant_id):
        left = day_slots(tenant_id, slug, slot[:10], owner=owner)["left"]
        if slot in left:
            return left[slot] + held
    return None


@activity.defn(name="real_availability")
async def real_availability(req_dict: dict[str, Any]) -> dict[str, Any]:
    """The slots a customer can still book, from the tenant's installed
    booking-agent config and its ledger.

    Returns {"slots": [...], "configured": bool, ...policy}. A time whose
    places are all taken is left out. `configured` is False when the agent
    has no house-rules config yet — the workflow then falls back to the
    check_availability LLM skill.
    """
    today_iso = str(req_dict.get("today") or "")
    date_iso = str(req_dict.get("date") or "") or _resolve_date(
        str(req_dict.get("date_hint") or ""), today_iso,
    )
    day = day_slots(
        str(req_dict.get("tenant_id") or ""), str(req_dict.get("slug") or ""), date_iso,
        party_size=int(req_dict.get("party_size") or 2),
        service_name=str(req_dict.get("service_name") or ""),
    )
    from providers.house_rules import slot_time

    left = day.pop("left")
    day["slots"] = [s for s in day["slots"] if left.get(slot_time(s), 0) > 0]
    return day


@activity.defn(name="create_booking")
async def create_booking(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Saga step for a booking made from the page's form: writes the ledger
    through the `bookings_upsert` tool directly, with no model in between (the
    way `notify_booking` sends). The form already holds every field, so there
    is nothing for a model to decide, and a booking must not wait on one.

    Returns the same envelope as `run_microagent`. `output.status` is
    "slot_full", with no booking_id, when the time filled up first.
    """
    inputs = dict(req_dict.get("inputs") or {})
    ctx = TenantContext(
        str(req_dict.get("tenant_id") or ""), str(req_dict.get("user_id") or ""),
        str(req_dict.get("session_id") or ""),
    )
    fields = ("idempotency_key", "business_id", "slot", "user_contact", "party_size",
              "customer_name", "customer_email", "customer_phone", "vertical", "notes")
    out = dispatch_tool("bookings_upsert", ctx, {k: inputs[k] for k in fields if inputs.get(k)})
    return {"role": "create_booking", "output": out, "steps": 0}


@activity.defn(name="notify_booking")
async def notify_booking(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Saga step — dispatches the `notify_send` tool directly (no LLM).

    The tool always writes the tenant's dashboard feed and raises when that
    write fails — that exception is what triggers saga compensation. Email
    (Resend) and Expo push are best-effort inside the tool and never raise.
    """
    tenant_id = str(req_dict.get("tenant_id") or "")
    user_id = str(req_dict.get("user_id") or "")
    session_id = str(req_dict.get("session_id") or "")
    booking_id = str(req_dict.get("booking_id") or "")
    ctx = TenantContext(tenant_id, user_id, session_id)
    result = dispatch_tool("notify_send", ctx, {
        "booking_id": booking_id,
        "kind": str(req_dict.get("kind") or "booking_confirmed"),
        "channel": str(req_dict.get("channel") or "push"),
        "message": str(req_dict.get("message") or ""),
        "status_label": str(req_dict.get("status_label") or "confirmed"),
        "business_name": str(req_dict.get("business_name") or ""),
        "slot": str(req_dict.get("slot") or ""),
        "party_size": req_dict.get("party_size"),
        "user_contact": str(req_dict.get("user_contact") or ""),
    })
    activity.logger.info(
        "notify_booking: tenant=%s session=%s booking_id=%s sent=%s channel=%s",
        tenant_id, session_id, booking_id,
        bool(result.get("sent")), result.get("channel"),
    )
    return {
        **result,
        "sent": bool(result.get("sent", False)),
        "channel": str(result.get("channel") or "unknown"),
    }


# ─────────────────────────────────────────────────────────── deposits (Stripe)


@activity.defn(name="collect_deposit")
async def collect_deposit(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Saga step — create a Stripe deposit PaymentIntent for a booking.

    Returns a dict the workflow surfaces to the client so the browser can
    mount the Payment Element:
        {client_secret, publishable_key, amount_cents, currency, payment_intent_id}
    On success the booking is marked `pending_payment` / `requires_payment`.

    When Stripe is disabled or intent creation fails, returns {} and flips the
    booking straight to `confirmed` (no deposit) so the saga proceeds normally
    — a merchant who configured a deposit but hasn't wired Stripe still gets a
    working booking rather than a stuck one.
    """
    from services import payments
    from workflows.bookings_store import bookings_for

    tenant_id = str(req_dict.get("tenant_id") or "")
    booking_id = str(req_dict.get("booking_id") or "")
    amount_cents = int(req_dict.get("amount_cents") or 0)
    currency = str(req_dict.get("currency") or "") or payments.default_currency()
    store = bookings_for(tenant_id)

    intent = payments.create_deposit_intent(
        amount_cents=amount_cents,
        currency=currency,
        metadata={"booking_id": booking_id, "tenant_id": tenant_id},
    )
    if intent and intent.get("client_secret"):
        store.attach_deposit(
            booking_id, payment_intent_id=intent["id"],
            deposit_cents=amount_cents, currency=currency,
        )
        # Persist the reminder policy so settle can confirm + schedule it.
        store.set_reminder_policy(
            booking_id,
            reminder_minutes=int(req_dict.get("reminder_minutes") or 0),
            confirm_customer=bool(req_dict.get("confirm_customer")),
            business_name=str(req_dict.get("business_name") or ""),
        )
        return {
            "client_secret": intent["client_secret"],
            "publishable_key": payments.publishable_key(),
            "amount_cents": amount_cents,
            "currency": currency,
            "payment_intent_id": intent["id"],
        }
    # No deposit collected → confirm the booking outright.
    store.set_payment(booking_id, payment_status="none", status="confirmed")
    return {}


# ─────────────────────────────────────────────── confirmations + reminders


def _fmt_slot(slot: str) -> str:
    """ISO slot → a human string for emails ('Mon 14 Aug, 7:00 PM')."""
    from datetime import datetime
    try:
        dt = datetime.fromisoformat(slot.replace("Z", ""))
    except ValueError:
        return slot
    return dt.strftime("%a %-d %b, %-I:%M %p")


def _cannot_come(tenant_id: str) -> str:
    """The closing lines of a letter to a customer: where to cancel."""
    from surface.web_shell import page_url

    return ("If you cannot come, cancel from their page so someone else can have the time:\n"
            f"{page_url(tenant_id)}")


@activity.defn(name="send_confirmation")
async def send_confirmation(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Email the customer a booking confirmation (when the agent is configured
    to and we have their email). Best-effort — never raises."""
    from services import email

    if not req_dict.get("confirm_customer"):
        return {"sent": False, "reason": "disabled"}
    to = str(req_dict.get("customer_email") or "")
    business = str(req_dict.get("business_name") or "the business")
    when = _fmt_slot(str(req_dict.get("slot") or ""))
    sent = email.send_email(
        to=to,
        subject=f"Your booking at {business} is confirmed",
        body=(f"You are booked at {business} for {when}.\n\n"
              f"{_cannot_come(str(req_dict.get('tenant_id') or ''))}\n\n"
              f"Your booking number is {req_dict.get('booking_id')}."),
    )
    return {"sent": bool(sent)}


@activity.defn(name="reminder_due")
async def reminder_due(req_dict: dict[str, Any]) -> dict[str, Any]:
    """When a booking's reminder is due: {"at": unix seconds}, 0 when the
    slot is not a time. The slot is the business's wall clock time, so its
    zone is read here; a workflow cannot open the zone files."""
    from datetime import timedelta
    from tenancy import clock

    at = clock.instant(str(req_dict.get("tenant_id") or ""), str(req_dict.get("slot") or ""))
    if at is None:
        return {"at": 0.0}
    return {"at": (at - timedelta(minutes=int(req_dict.get("reminder_minutes") or 0))).timestamp()}


@activity.defn(name="send_reminder")
async def send_reminder(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Fire a reminder for a booking — customer email + merchant feed. Skips if
    the booking was cancelled in the meantime (defensive re-check)."""
    from services import email
    from workflows.bookings_store import bookings_for
    from tenancy.notifications import append as feed_append

    tenant_id = str(req_dict.get("tenant_id") or "")
    booking_id = str(req_dict.get("booking_id") or "")
    booking = bookings_for(tenant_id).get(booking_id)
    if booking is None or booking.status != "confirmed":
        return {"sent": False, "reason": "not_confirmed"}

    business = str(req_dict.get("business_name") or "the business")
    when = _fmt_slot(booking.slot)
    email.send_email(
        to=str(booking.customer_email or ""),
        subject=f"Reminder: your booking at {business}",
        body=f"This is a reminder of your booking at {business}, {when}.\n\n{_cannot_come(tenant_id)}",
    )
    feed_append(
        tenant_id, kind="booking_reminder", title="Upcoming booking",
        body=f"Reminder sent for booking {booking_id} at {when}.",
        data={"booking_id": booking_id, "slot": booking.slot},
    )
    return {"sent": True}


# ─────────────────────────────────────────────────────────── orders (multi-service)


@activity.defn(name="create_order")
async def create_order(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Multi-service order create — idempotency-keyed.

    When `provider != "local"` the adapter is invoked first; the local
    ledger row records the provider outcome (provider_ref = reservation id
    on confirmed, URL on deeplink, empty on fallback).
    """
    from services.orders_store import orders_for, order_to_dict
    from providers.registry import get_provider

    tenant_id = str(req_dict.get("tenant_id") or "")
    user_id = str(req_dict.get("user_id") or "")
    session_id = str(req_dict.get("session_id") or "")
    place_id = str(req_dict.get("place_id") or "")
    venue_name = str(req_dict.get("venue_name") or "")
    date = str(req_dict.get("date") or "")
    slot = str(req_dict.get("slot") or "")
    pro_id = str(req_dict.get("pro_id") or "")
    services_list = list(req_dict.get("services") or [])
    idempotency_key = str(req_dict.get("idempotency_key") or "")
    provider_name = str(req_dict.get("provider") or "local")
    user_contact = str(req_dict.get("user_contact") or "")

    if not (tenant_id and user_id and place_id and date and slot and idempotency_key):
        raise ValueError("create_order: missing required fields")
    if not services_list:
        raise ValueError("create_order: services must be non-empty")

    provider_ref = ""
    provider_kind = ""
    if provider_name and provider_name != "local":
        adapter = get_provider(provider_name)
        if adapter is not None:
            slot_iso = f"{date}T{slot}" if "T" not in slot else slot
            pr = adapter.book(
                provider_id=place_id,
                slot=slot_iso,
                user_contact=user_contact,
                idempotency_key=idempotency_key,
            )
            provider_kind = pr.kind
            if pr.kind in ("confirmed", "deeplink"):
                provider_ref = pr.provider_ref
            # "failed" / "unsupported" → fall through to local ledger

    order = orders_for(tenant_id).create_order(
        tenant_id=tenant_id,
        user_id=user_id,
        place_id=place_id,
        venue_name=venue_name,
        date=date,
        slot=slot,
        pro_id=pro_id,
        services=services_list,
        idempotency_key=idempotency_key,
        provider=provider_name,
        provider_ref=provider_ref,
    )
    audit_write(
        tenant_id=tenant_id, session_id=session_id, user_id=user_id,
        role="create_order", status="ok", has_output=True,
        detail=f"order_id={order.order_id} provider={provider_name} kind={provider_kind}",
    )
    return {
        "order": order_to_dict(order),
        "provider_kind": provider_kind,
        "provider_ref": provider_ref,
    }


@activity.defn(name="cancel_order")
async def cancel_order(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Multi-service order cancel — idempotent.

    Fans out to the provider adapter's `cancel()` when the order was
    booked through a non-local provider AND we hold a provider_ref.
    """
    from services.orders_store import orders_for
    from providers.registry import get_provider

    tenant_id = str(req_dict.get("tenant_id") or "")
    user_id = str(req_dict.get("user_id") or "")
    session_id = str(req_dict.get("session_id") or "")
    order_id = str(req_dict.get("order_id") or "")
    reason = str(req_dict.get("reason") or "")

    if not (tenant_id and order_id):
        raise ValueError("cancel_order: missing required fields")

    store = orders_for(tenant_id)
    order = store.get_order(order_id)

    provider_status = ""
    if order and order.provider and order.provider != "local" and order.provider_ref:
        adapter = get_provider(order.provider)
        if adapter is not None:
            can_cancel = getattr(adapter, "can_book_directly", lambda: False)()
            if can_cancel:
                pr = adapter.cancel(provider_ref=order.provider_ref, reason=reason)
                provider_status = pr.kind

    status = store.cancel(order_id, reason)
    audit_write(
        tenant_id=tenant_id, session_id=session_id, user_id=user_id,
        role="cancel_order", status="ok", has_output=True,
        detail=f"order_id={order_id} status={status} provider_status={provider_status}",
    )
    return {
        "order_id": order_id,
        "status": status,
        "provider_status": provider_status,
    }
