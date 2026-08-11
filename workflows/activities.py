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
    "intake-clinic", "enquiry-generic",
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
        # No usable restaurant config → default (covers unknown slugs too,
        # which are treated as restaurant-style time-slot bookings).
        return dict(_DEFAULT_SCHEDULES.get(slug) or _DEFAULT_SCHEDULES["booking-restaurant"])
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


@activity.defn(name="real_availability")
async def real_availability(req_dict: dict[str, Any]) -> dict[str, Any]:
    """Compute real slots from the tenant's installed booking-agent config.

    Reads config.json for `slug` off the tenant's agents_dir, maps it to a
    house_rules schedule, and returns {"slots": [...], "configured": bool}.
    `configured` is False when the agent has no house-rules config yet — the
    workflow then falls back to the check_availability LLM skill.
    """
    from providers.house_rules import HouseRulesAdapter
    from surface.admin_v2 import _agents_dir, _installed_bundles, _read_config

    tenant_id = str(req_dict.get("tenant_id") or "")
    slug = str(req_dict.get("slug") or "")
    today_iso = str(req_dict.get("today") or "")
    date_iso = str(req_dict.get("date") or "") or _resolve_date(
        str(req_dict.get("date_hint") or ""), today_iso,
    )
    party_size = int(req_dict.get("party_size") or 2)
    service_name = str(req_dict.get("service_name") or "")

    bundle_dir = _installed_bundles(_agents_dir(tenant_id)).get(slug)
    config = _read_config(bundle_dir) if bundle_dir is not None else {}
    schedule = _config_to_schedule(slug, config)
    # Booking policy the merchant configured — carried to the saga at confirm.
    policy = {
        "deposit_cents": int(config.get("deposit_cents") or 0),
        "reminder_minutes": int(config.get("reminder_minutes") or 0),
        "confirm_customer": bool(config.get("confirm_customer", False)),
    }
    adapter = HouseRulesAdapter(schedule)
    if not adapter.is_configured() or not date_iso:
        return {"slots": [], "configured": False, **policy}
    slots = adapter.availability(
        provider_id=slug, date_iso=date_iso,
        party_size=party_size, service_name=service_name,
    )
    return {"slots": slots, "configured": True, **policy}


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
    return dt.strftime("%a %d %b, %-I:%M %p")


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
        body=(f"You're booked at {business} for {when}.\n\n"
              f"Booking reference: {req_dict.get('booking_id')}\n\n"
              "See you then!"),
    )
    return {"sent": bool(sent)}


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
        body=f"A reminder for your booking at {business} — {when}. See you soon!",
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
