"""ConversationWorkflow — one Temporal Workflow per (tenant, user, session).

Long-lived. Awaits `user_message` signals. For each message:
  1. Collect an internal **trace** by calling micro-agents (classify_intent,
     optionally resolve_business + check_availability, optionally booking_saga).
  2. Run `synthesize_response` over the trace to produce ONE user-facing reply
     with a structured `action` payload the client can render.
  3. Push both the raw trace entries (for audit + admin debug) AND a final
     `say` reply (the user-facing one) to the replies queue.

The Maps surface renders only `say` replies → no more "CLASSIFY · BOOK"
bubbles leaking into the user's chat. The admin debug pane (showDebug=true)
keeps the full trace visible.

Workflow code is deterministic — no Date.now(), no random, no direct I/O.
All side effects live in Activities (workflows/activities.py).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from providers.house_rules import slot_time as _slot_time
    from workflows.saga_booking import SagaInput, run_booking_saga


# Candidate platform → booking provider adapter. Google Places can't take
# bookings, so "google"-sourced candidates fall back to house_rules; future
# adapters are one entry each.
_PLATFORM_TO_PROVIDER = {"resy": "resy"}


def provider_for_platform(platform: str) -> str:
    return _PLATFORM_TO_PROVIDER.get(platform, "house_rules")


# Marketplace booking-capable agents, most-specialized first. The workflow
# runs the classify→resolve→availability chain for any of these; the first
# one the tenant has installed becomes the synthesizer voice for booking turns.
_BOOKING_AGENTS = ("intake-clinic", "booking-salon", "booking-restaurant", "booking-appointments")

# Human-facing labels for the "not enabled yet" graceful reply.
_AGENT_LABELS = {
    "enquiry-generic": "answering questions",
    "booking-restaurant": "table booking",
    "booking-salon": "appointment booking",
    "intake-clinic": "clinic intake",
    "booking-appointments": "appointment booking",
    "booking": "booking",
}

# Booking-agent slug → vertical, stamped on the booking record so the console
# can group/prep by type. Empty when the slug is unknown/None.
_AGENT_VERTICALS = {
    "booking-restaurant": "restaurant",
    "booking-salon": "salon",
    "intake-clinic": "clinic",
}


def _agent_vertical(slug: str | None) -> str:
    return _AGENT_VERTICALS.get(slug or "", "")


def _email_or_blank(value: str) -> str:
    """user_contact doubles as user_id when no real contact was given; only
    treat it as an email when it looks like one."""
    return value if isinstance(value, str) and "@" in value else ""


def _booking_agent(installed: list[str], preferred: str | None = None) -> str | None:
    """The booking-capable agent to use. Honors the customer's `preferred`
    selection (the envelope's agent) when it's an installed booking agent;
    otherwise falls back to most-specialized-first priority."""
    if preferred in _BOOKING_AGENTS and preferred in installed:
        return preferred
    for slug in _BOOKING_AGENTS:
        if slug in installed:
            return slug
    return None


def local_date_iso(utc_now: Any, offset_minutes: int) -> str:
    """The date on a clock `offset_minutes` ahead of UTC. At half past one in
    the morning in India it is already tomorrow there, and still today in
    UTC."""
    return (utc_now + timedelta(minutes=offset_minutes)).date().isoformat()


@dataclass
class SessionInput:
    """Workflow start argument — identifies the tenant + user + session triple."""

    tenant_id: str
    user_id: str
    session_id: str
    # Test hook: override which compute backend the micro-agents use.
    force_backend: str | None = None
    # Test hook: force a saga step (e.g. "notify") to fail so the
    # compensation path can be verified end-to-end.
    force_fail_step: str | None = None
    # Optional contact info attached to bookings created in this session.
    user_contact: str = ""
    # How far the business's clock is ahead of UTC, in minutes, when the chat
    # opened. "Today" in a conversation is the business's date, and a workflow
    # cannot look a time zone up for itself.
    tz_offset_minutes: int = 0


@dataclass
class Reply:
    seq: int
    role: str       # the micro-agent that produced it; "say" = synthesized user-facing
    content: dict[str, Any]


@workflow.defn(name="ConversationWorkflow")
class ConversationWorkflow:
    """Driven by user_message signals; replies are collected on the workflow."""

    def __init__(self) -> None:
        self._inbox: list[str] = []
        self._replies: list[Reply] = []
        self._reply_seq: int = 0
        self._closed: bool = False
        self._input: SessionInput | None = None
        # Pending booking state — populated after check_availability,
        # consumed by the confirm-intent path. None when no offer is open.
        self._pending: dict[str, Any] | None = None
        # Test hook flowed through to the saga so compensation paths are testable.
        self._force_fail_step: str | None = None
        # Rolling conversation history passed into classify_intent +
        # synthesize_response so the LLM has context. Bounded to last 6
        # turns to keep prompts cheap.
        self._history: list[dict[str, str]] = []
        # Candidates from the most recent show_candidates synthesizer action.
        # Used to resolve ordinal refs ("the second one") into a concrete pick.
        self._last_candidates: list[dict[str, Any]] = []
        # Most recent geolocation parsed from the trailing "[@lat,lng]" marker
        # the frontend appends to each user message.
        self._user_location: dict[str, float] | None = None
        # Best-match business from the most recent resolve — the enquiry
        # skill's profile grounding. Empty until a lookup lands.
        self._business_profile: dict[str, Any] = {}
        # Tenant's installed + enabled agent slugs, refreshed once per turn
        # (installs are rare mid-session; a per-turn Activity read is cheap
        # and keeps a newly-installed agent live without a reconnect).
        self._installed: list[str] = []
        # The tenant's claimed business (storefront), fetched once per session
        # and cached. On a merchant storefront the business is already known,
        # so booking/enquiry use this instead of re-discovering it. None until
        # the first fetch; {} means "fetched, no claimed business" (discovery).
        self._tenant_business: dict[str, Any] | None = None
        self._tenant_business_fetched: bool = False
        # The agent slug the customer selected in the UI (from the message
        # envelope). Drives dispatch when a tenant has multiple booking agents.
        self._selected_agent: str | None = None
        # Customer email captured at booking time (Google sign-in or guest).
        # Persisted on the booking so confirmations/reminders can reach them.
        self._customer_email: str = ""
        # Bookings made on the page's form, waiting their turn (`book` signal).
        self._bookings: list[dict[str, Any]] = []

    # ─────────────────────────────────────────────────── signals & queries

    @workflow.signal
    def user_message(self, text: str) -> None:
        if self._closed:
            return
        # Persist the user message as a reply too so reconnecting clients
        # can replay the full bidirectional history via replies_since.
        # Without this, navigating away + back leaves user bubbles missing
        # (only agent replies survive).
        self._push_reply("user", {"text": text})
        self._inbox.append(text)

    @workflow.signal
    def set_contact(self, email: str) -> None:
        """Customer identity captured at booking (Google sign-in or guest
        email). Stored on the booking so confirmations/reminders can reach
        them; overwrites any prior value for this session."""
        if isinstance(email, str) and "@" in email:
            self._customer_email = email.strip()

    @workflow.signal
    def book(self, req: dict[str, Any]) -> None:
        """A booking made on the business page's form: {slot, agent, name,
        phone, notes}. The customer picked the time there and answered the business's
        questions, so there is no message for a model to read. It is logged as
        a user line so a reconnecting client sees what was asked."""
        if self._closed or not isinstance(req, dict) or not req.get("slot"):
            return
        self._push_reply("user", {"text": f"Book {_human_time(str(req['slot']))}"})
        self._bookings.append(dict(req))

    @workflow.signal
    def close(self) -> None:
        self._closed = True

    @workflow.query
    def replies_since(self, seq: int) -> list[dict[str, Any]]:
        """Return all replies with seq > the given value (long-poll style)."""
        return [
            {"seq": r.seq, "role": r.role, "content": r.content}
            for r in self._replies if r.seq > seq
        ]

    @workflow.query
    def state(self) -> dict[str, Any]:
        return {
            "inbox_pending": len(self._inbox),
            "replies_total": len(self._replies),
            "closed": self._closed,
            "has_pending_offer": self._pending is not None,
        }

    # ─────────────────────────────────────────────────── main loop

    @workflow.run
    async def run(self, inp: SessionInput) -> int:
        self._input = inp
        self._force_fail_step = inp.force_fail_step
        while not self._closed:
            try:
                await workflow.wait_condition(
                    lambda: bool(self._inbox) or bool(self._bookings) or self._closed,
                    timeout=timedelta(hours=24),
                )
            except TimeoutError:
                self._closed = True
                break

            if self._closed:
                break
            if self._bookings:
                await self._handle_booking(self._bookings.pop(0))
                continue
            if not self._inbox:
                continue

            text = self._inbox.pop(0)
            await self._handle_message(text)
        return len(self._replies)

    # ─────────────────────────────────────────────────── handler

    def _today_iso(self) -> str:
        """Today's date at the business."""
        assert self._input is not None
        return local_date_iso(workflow.now(), self._input.tz_offset_minutes)

    async def _handle_message(self, text: str) -> None:
        """Drive a single user turn: run upstream micro-agents, collect their
        outputs into a turn-trace, synthesize one user-facing reply."""
        assert self._input is not None
        today_iso = self._today_iso()
        trace: list[dict[str, Any]] = []

        # Strip the frontend's "[biz:<place_id> agent:<slug>]" storefront
        # envelope so the classifier never mistakes the place_id for a
        # business_query, then the trailing "[@lat,lng]" geolocation marker.
        text, selected_agent = _strip_envelope(text)
        if selected_agent:
            self._selected_agent = selected_agent
        text, user_location = _extract_geolocation(text)

        # Expand ordinal references to concrete candidate names so the LLM
        # has something to resolve. "the second one" → "book {candidate[1].name}".
        text = _expand_ordinal(text, self._last_candidates)
        self._user_location = user_location

        # Record this user turn before classification so the LLM sees it as
        # the latest in the history window.
        self._history.append({"role": "user", "content": text})
        self._history = self._history[-12:]  # keep last 6 turns (user + agent)

        # Refresh which agents this tenant has installed + enabled. Drives
        # dispatch: an intent whose agent isn't installed gets a graceful
        # "not enabled yet" reply instead of running a chain the merchant
        # never turned on.
        self._installed = await self._fetch_installed()

        # On a storefront the business is already claimed by the tenant, so the
        # chain must not re-discover it. Fetch once, cache for the session.
        claimed = await self._fetch_tenant_business()

        # 1. classify_intent — what does the user want? History is passed so
        # follow-ups like "near mumbai" carry the prior topic forward.
        cls = await self._call_agent("classify_intent", {
            "text": text,
            "today": today_iso,
            "history": self._history[:-1],  # everything before the current msg
            "pending": self._pending_summary(),
        })
        cls_out = cls.get("output", {})
        trace.append({"role": "classify_intent", "output": cls_out})
        self._push_reply("classify_intent", cls_out)
        kind = str(cls_out.get("kind", "smalltalk"))

        # Override: when a slot is on offer and the user message explicitly
        # references one of those slots' ISO datetimes, treat as confirm
        # regardless of classifier output. Frontend slot-button clicks send
        # "yes book <iso>" which the LLM sometimes reads as `book`.
        if self._pending and self._pending.get("slots"):
            chosen = _pick_slot(text, list(self._pending["slots"]))
            iso_present = bool(_ISO_DT_RE.search(text))
            if iso_present and chosen in self._pending["slots"]:
                kind = "confirm"

        # The model gave nothing back, so what the customer asked is unknown.
        # Say so. Falling through would answer every message with the welcome
        # line, which reads as if the message had been ignored. (A slot tap
        # needs no classifier, so a confirm turn carries on.)
        if cls.get("error") and not cls_out and kind != "confirm":
            trace.append({"role": "system", "output": {"note": "agent unavailable"}})
            self._finalize_say(_unavailable_say(claimed), None)
            return

        # 2. Branch on intent kind, but keep collecting the trace.
        # Push interim status replies so the user sees progress before the
        # synthesizer lands (each LLM call is ~2-3s). Each user-triggered
        # intent is gated on the tenant having the matching agent enabled.
        if kind in ("book", "query"):
            if self._agent_missing(_booking_agent(self._installed, self._selected_agent)):
                self._reply_not_enabled("booking", trace)
                return
            # On a storefront skip the "Looking up …" status — the business is
            # already known — and reflect the claimed name instead.
            look_note = (
                f"Checking availability at {claimed['name']}…" if claimed.get("name")
                else f"Looking up {str(cls_out.get('business_query') or '').strip() or text}…"
            )
            self._push_reply("system", {"note": look_note})
            await self._handle_lookup(text, cls_out, today_iso, trace, claimed)
        elif kind == "question":
            enq = "enquiry-generic" if "enquiry-generic" in self._installed else None
            if self._agent_missing(enq):
                self._reply_not_enabled("enquiry-generic", trace)
                return
            self._push_reply("system", {"note": "Checking that for you…"})
            if await self._handle_question(text, today_iso, trace, claimed):
                return  # enquiry reply IS the user-facing say; skip the synthesizer
        elif kind == "confirm":
            biz = (self._pending or {}).get("business_name", "your booking")
            self._push_reply("system", {"note": f"Confirming {biz}…"})
            if await self._handle_confirm_with_trace(trace, text):
                return  # deposit turn finalized its own say+action; skip synth
        elif kind == "cancel":
            self._handle_cancel(trace)
        # else: smalltalk → trace is just classify_intent; synthesizer ad-libs

        # 3. Synthesize the user-facing reply over the full trace, in the
        # voice of the tenant's installed booking agent when this is a
        # booking-shaped turn. The claimed business is passed so greeting /
        # smalltalk turns speak AS the business ("Welcome to <name> …") rather
        # than asking which business the user wants.
        await self._emit_synthesized_reply(
            text, trace, today_iso, self._synth_role(kind), claimed,
        )

    async def _handle_lookup(
        self, text: str, cls_out: dict[str, Any],
        today_iso: str, trace: list[dict[str, Any]],
        claimed: dict[str, Any],
    ) -> None:
        """Resolve a business and (when a single match is found) offer slots.

        On a storefront the tenant's claimed business IS the resolved match,
        so resolve_business is skipped entirely; discovery only runs when the
        tenant has no claimed business (back-compat)."""
        best = _business_as_best(claimed)
        if best is not None:
            # Storefront: use the claimed business directly, skip discovery.
            self._push_reply("resolve_business", {"best_match": best, "source": "storefront"})
            trace.append({"role": "resolve_business",
                          "output": {"best_match": best, "source": "storefront"}})
        else:
            best = await self._discover_business(text, cls_out, today_iso, trace)
            if best is None:
                return

        business_name = str(best.get("name") or "")
        if not business_name:
            return
        self._business_profile = dict(best)

        self._push_reply("system", {"note": f"Checking availability at {business_name}…"})

        # Prefer real config-driven slots when the tenant has a configured
        # booking agent (house-rules schedule). Falls back to the LLM
        # check_availability skill otherwise (back-compat).
        s_out = await self._real_availability(cls_out, today_iso)
        if s_out is None:
            slots = await self._call_agent(
                "check_availability",
                {
                    "business_name": business_name,
                    "category": str(best.get("category") or ""),
                    "date_hint": str(cls_out.get("date_hint") or ""),
                    "today": today_iso,
                },
            )
            s_out = slots.get("output", {})
        trace.append({"role": "check_availability", "output": s_out})
        self._push_reply("check_availability", s_out)

        slot_list = s_out.get("slots") or []
        if isinstance(slot_list, list) and slot_list:
            self._pending = self._offer(best, slot_list, s_out, int(cls_out.get("party_size") or 0))

    def _offer(
        self, best: dict[str, Any], slot_list: list[Any], s_out: dict[str, Any], party_size: int,
    ) -> dict[str, Any]:
        """The pending offer for a business and its free slots: what a confirm
        turn, or a booking from the page's form, hands to the saga."""
        business_name = str(best.get("name") or "")
        return {
            # Internal business_id used by the saga's idempotency key. Derived
            # from name+neighborhood so retries hit the same row.
            "business_id": f"{business_name}|{best.get('neighborhood') or ''}".lower(),
            "business_name": business_name,
            # Salon slots are {time, stylist} dicts; the pending offer
            # tracks the ISO time so slot-pick matching still works.
            "slots": [_slot_time(s) for s in slot_list],
            "provider": provider_for_platform(str(best.get("platform") or "")),
            # Fidelity carried to the booking so the merchant can prep.
            "party_size": party_size,
            "vertical": _agent_vertical(_booking_agent(self._installed, self._selected_agent)),
            # Deposit (paise/cents) configured on the booking agent; 0 = none.
            "deposit_cents": int((s_out or {}).get("deposit_cents") or 0),
            # Reminder + confirmation policy from the agent config.
            "reminder_minutes": int((s_out or {}).get("reminder_minutes") or 0),
            "confirm_customer": bool((s_out or {}).get("confirm_customer", False)),
        }

    async def _handle_booking(self, req: dict[str, Any]) -> None:
        """Book the time picked on the page's form. No model is involved: the
        time is checked against the day's free slots as they are now, then the
        saga writes the booking directly. One reply comes back, carrying the
        outcome (confirmed, a deposit to pay, or why it did not go through)."""
        assert self._input is not None
        slot = str(req.get("slot") or "")
        self._installed = await self._fetch_installed()
        slug = _booking_agent(self._installed, str(req.get("agent") or "") or self._selected_agent)
        best = _business_as_best(await self._fetch_tenant_business())

        def refuse(reason: str) -> None:
            self._finalize_say(f"Booking didn't complete: {reason}.",
                               {"kind": "booking_failed", "reason": reason})

        if slug is None or best is None:
            refuse("this business does not take bookings here yet")
            return
        self._selected_agent = slug
        party = int(req.get("party_size") or 0)
        day = await workflow.execute_activity(
            "real_availability",
            args=[{"tenant_id": self._input.tenant_id, "slug": slug, "date": slot[:10],
                   "today": self._today_iso(), "party_size": party or 2,
                   "service_name": str(req.get("service") or "")}],
            start_to_close_timeout=timedelta(seconds=10),
            retry_policy=RetryPolicy(initial_interval=timedelta(seconds=1), maximum_attempts=3),
        )
        free = [_slot_time(s) for s in (day.get("slots") or [])] if isinstance(day, dict) else []
        if slot not in free:
            refuse("that time has just been taken, please pick another")
            return
        self._pending = self._offer(best, [slot], day, party)
        trace: list[dict[str, Any]] = []
        if await self._handle_confirm_with_trace(
            trace, slot, direct=True,
            notes=str(req.get("notes") or ""), customer_name=str(req.get("name") or ""),
            customer_phone=str(req.get("phone") or ""),
        ):
            return  # a deposit is due; that turn carried its own reply
        say, action = _fallback_reply(trace, self._pending, str(best.get("name") or ""))
        self._finalize_say(say, action)

    async def _discover_business(
        self, text: str, cls_out: dict[str, Any],
        today_iso: str, trace: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        """Discovery path — resolve a business via resolve_business.

        Only runs for tenants with NO claimed business (back-compat with the
        pre-storefront discovery flow). Returns the confident single match, or
        None when there is nothing to check availability against."""
        business_query = str(cls_out.get("business_query") or "").strip()
        # When the classifier strips too much (e.g. "pizza places in mumbai"
        # → business_query="Mumbai"), the original user text carries the
        # category + location together. Pass both so resolve_business can
        # pick the richer signal.
        if not business_query:
            business_query = text

        resolve_inputs: dict[str, Any] = {
            "business_query": business_query,
            "user_text": text,
            "today": today_iso,
        }
        if self._user_location is not None:
            resolve_inputs["user_location"] = dict(self._user_location)
        resolved = await self._call_agent("resolve_business", resolve_inputs)
        r_out = resolved.get("output", {})
        trace.append({"role": "resolve_business", "output": r_out})
        self._push_reply("resolve_business", r_out)

        # Only run availability when we have a single confident match.
        best = r_out.get("best_match")
        return best if isinstance(best, dict) else None

    async def _handle_question(
        self, text: str, today_iso: str, trace: list[dict[str, Any]],
        claimed: dict[str, Any],
    ) -> bool:
        """Run the enquiry skill; emit its answer directly as the `say` reply.

        Retrieval (doc_context) is injected activity-side — the workflow only
        passes the question + whatever business profile it has. On a storefront
        the claimed business seeds the profile so answers are grounded in the
        merchant. Returns False when the skill produced no answer.
        """
        best = _business_as_best(claimed)
        if best is not None and not self._business_profile:
            self._business_profile = dict(best)
        enq = await self._call_agent("enquiry-generic", {
            "question": text,
            "business_profile": dict(self._business_profile),
            "today": today_iso,
        })
        e_out = enq.get("output", {}) or {}
        trace.append({"role": "enquiry-generic", "output": e_out})
        self._push_reply("enquiry-generic", e_out)
        say = str(e_out.get("say") or "").strip()
        if not say:
            return False
        self._finalize_say(say, None)
        return True

    def _handle_cancel(self, trace: list[dict[str, Any]]) -> None:
        if self._pending:
            self._pending = None
            trace.append({"role": "system", "output": {"note": "cleared pending offer"}})
        else:
            trace.append({"role": "system", "output": {"note": "no pending offer"}})

    async def _handle_confirm_with_trace(
        self, trace: list[dict[str, Any]], text: str, *,
        direct: bool = False, notes: str = "", customer_name: str = "", customer_phone: str = "",
    ) -> bool:
        """Run the booking saga for a confirm turn. Returns True when it
        finalized its own user-facing say (deposit path) so the caller skips
        the LLM synthesizer; False lets the synth speak (confirmed / failed).
        `direct`, `notes`, `customer_name` and `customer_phone` come with a
        booking made on the page's form (see `_handle_booking`)."""
        assert self._input is not None
        if not self._pending or not self._pending.get("slots"):
            trace.append({"role": "system", "output": {"note": "no pending offer"}})
            return False

        # User may have clicked a specific slot button (frontend sends
        # "yes book 2026-06-22T19:30:00") — match it against pending. Falls
        # back to the first offered slot only when no datetime is present.
        chosen_slot = _pick_slot(text, list(self._pending["slots"]))

        saga_in = SagaInput(
            tenant_id=self._input.tenant_id,
            user_id=self._input.user_id,
            session_id=self._input.session_id,
            business_id=str(self._pending["business_id"]),
            slot=chosen_slot,
            provider=str(self._pending.get("provider") or "house_rules"),
            business_name=str(self._pending.get("business_name") or ""),
            user_contact=self._input.user_contact or self._input.user_id,
            party_size=int(self._pending.get("party_size") or 0),
            vertical=str(self._pending.get("vertical") or ""),
            customer_email=self._customer_email or _email_or_blank(self._input.user_contact),
            deposit_cents=int(self._pending.get("deposit_cents") or 0),
            reminder_minutes=int(self._pending.get("reminder_minutes") or 0),
            confirm_customer=bool(self._pending.get("confirm_customer", False)),
            business_name_for_email=str(self._pending.get("business_name") or ""),
            notes=notes,
            customer_name=customer_name,
            customer_phone=customer_phone,
            direct=direct,
            force_fail_step=self._force_fail_step,
            force_backend=self._input.force_backend,
        )
        result = await run_booking_saga(saga_in)
        saga_out: dict[str, Any] = {
            "booking_id": result.booking_id,
            "status": result.status,
            "note": result.note,
            "business_name": self._pending.get("business_name", ""),
            "slot": chosen_slot,
        }
        # A deposit-required booking surfaces the Stripe payload so the client
        # can collect payment; the offer stays pending until the deposit settles.
        if result.status == "requires_deposit" and result.deposit:
            saga_out["deposit"] = result.deposit
        trace.append({"role": "booking_saga", "output": saga_out})
        self._push_reply("booking_saga", saga_out)

        if result.status == "requires_deposit" and result.deposit:
            # Emit the collect_deposit action deterministically — the Stripe
            # client_secret never goes through the LLM synthesizer.
            dep = result.deposit
            amount = int(dep.get("amount_cents") or 0) / 100
            currency = str(dep.get("currency") or "").upper()
            name = str(self._pending.get("business_name") or "this business")
            say = (
                f"To hold your spot at {name}, a {amount:.0f} {currency} deposit "
                "is required. Add your card below to confirm — it's refundable."
            )
            self._finalize_say(say, {
                "kind": "collect_deposit",
                "booking_id": result.booking_id,
                "business_name": name,
                "slot": chosen_slot,
                "client_secret": dep.get("client_secret"),
                "publishable_key": dep.get("publishable_key"),
                "amount_cents": dep.get("amount_cents"),
                "currency": dep.get("currency"),
            })
            return True

        if result.status == "confirmed":
            self._pending = None
        return False

    async def _emit_synthesized_reply(
        self, text: str, trace: list[dict[str, Any]], today_iso: str,
        synth_role: str = "synthesize_response",
        claimed: dict[str, Any] | None = None,
    ) -> None:
        """Run the synthesizer (or the installed booking-agent voice) over the
        turn-trace; push the result as the single user-facing `say` reply."""
        business_name = str((claimed or {}).get("name") or "")
        # On synthesizer failure, fall back to a hand-shaped reply so the
        # user always sees SOMETHING.
        failed = False
        try:
            synth = await self._call_agent(
                synth_role,
                {
                    "user_message": text,
                    "trace": trace,
                    "today": today_iso,
                    "history": self._history[:-1],
                    "pending": self._pending_summary(),
                    # Grounds greeting/smalltalk in the claimed business so the
                    # reply greets AS the merchant, not "which business?".
                    "business": dict(claimed) if claimed else {},
                },
            )
            s_out = synth.get("output", {}) or {}
            say = str(s_out.get("say") or "").strip()
            action = s_out.get("action")
            failed = bool(synth.get("error"))
        except Exception:  # noqa: BLE001 — never let synth break the turn
            say = ""
            action = None
            failed = True

        if not say:
            say, action = _fallback_reply(
                trace, self._pending, business_name,
                unavailable=_unavailable_say(claimed or {}) if failed else "",
            )
        elif action is None and self._pending and self._pending.get("slots") and any(
            t.get("role") == "check_availability" and (t.get("output") or {}).get("slots")
            for t in trace
        ):
            # The synth sometimes narrates the slots but returns action:null —
            # observed ~2/2 in e2e smoke. Slot chips are a UI contract, not a
            # stylistic choice, so attach the action deterministically (same
            # policy as collect_deposit: structured payloads never ride on the
            # LLM). Only when THIS turn produced availability, so a stale
            # pending from an earlier turn can't resurrect chips on smalltalk.
            action = {
                "kind": "offer_slots",
                "business_name": str(self._pending.get("business_name") or ""),
                "slots": list(self._pending.get("slots") or []),
            }
        self._finalize_say(say, action)

    def _finalize_say(self, say: str, action: Any) -> None:
        """Push the single user-facing reply + do end-of-turn bookkeeping."""
        self._push_reply("say", {"say": say, "action": action})
        # Record agent turn so it joins the next prompt's history.
        self._history.append({"role": "assistant", "content": say})
        self._history = self._history[-12:]
        # If we just offered candidates, remember them for ordinal resolution
        # on the next turn. Otherwise clear so stale ordinals don't fire.
        if isinstance(action, dict) and action.get("kind") == "show_candidates":
            cands = action.get("candidates") or []
            self._last_candidates = [c for c in cands if isinstance(c, dict)]
        else:
            self._last_candidates = []

    def _pending_summary(self) -> dict[str, Any] | None:
        """Compact form of the pending offer for prompts. Hides internal IDs."""
        if not self._pending:
            return None
        return {
            "business_name": self._pending.get("business_name", ""),
            "slots": list(self._pending.get("slots") or [])[:5],
        }

    # ─────────────────────────────────────────────────── plumbing

    async def _call_agent(self, role: str, inputs: dict[str, Any]) -> dict[str, Any]:
        assert self._input is not None
        return await workflow.execute_activity(
            "run_microagent",
            args=[self._req(role, inputs)],
            start_to_close_timeout=timedelta(seconds=25),
            retry_policy=RetryPolicy(
                initial_interval=timedelta(seconds=1),
                maximum_attempts=3,
            ),
        )

    async def _fetch_installed(self) -> list[str]:
        """Installed + enabled agent slugs for this tenant (Activity read)."""
        assert self._input is not None
        result = await workflow.execute_activity(
            "installed_agents",
            args=[{"tenant_id": self._input.tenant_id}],
            start_to_close_timeout=timedelta(seconds=10),
            retry_policy=RetryPolicy(
                initial_interval=timedelta(seconds=1),
                maximum_attempts=3,
            ),
        )
        slugs = result.get("slugs") if isinstance(result, dict) else None
        return [str(s) for s in slugs] if isinstance(slugs, list) else []

    async def _fetch_tenant_business(self) -> dict[str, Any]:
        """The tenant's claimed business, fetched once per session and cached.

        Returns {} when the tenant has no claimed business (discovery path)."""
        assert self._input is not None
        if self._tenant_business_fetched:
            return self._tenant_business or {}
        result = await workflow.execute_activity(
            "tenant_business",
            args=[{"tenant_id": self._input.tenant_id}],
            start_to_close_timeout=timedelta(seconds=10),
            retry_policy=RetryPolicy(
                initial_interval=timedelta(seconds=1),
                maximum_attempts=3,
            ),
        )
        biz = result.get("business") if isinstance(result, dict) else None
        self._tenant_business = dict(biz) if isinstance(biz, dict) else {}
        self._tenant_business_fetched = True
        return self._tenant_business

    async def _real_availability(
        self, cls_out: dict[str, Any], today_iso: str,
    ) -> dict[str, Any] | None:
        """Config-driven slots via the real_availability Activity.

        Returns the availability output ({slots, ...}) when the tenant has a
        configured booking agent, or None so the caller falls back to the
        check_availability LLM skill (back-compat with unconfigured tenants)."""
        assert self._input is not None
        slug = _booking_agent(self._installed, self._selected_agent)
        if slug is None:
            return None
        result = await workflow.execute_activity(
            "real_availability",
            args=[{
                "tenant_id": self._input.tenant_id,
                "slug": slug,
                "date_hint": str(cls_out.get("date_hint") or ""),
                "today": today_iso,
                "service_name": str(cls_out.get("service") or ""),
            }],
            start_to_close_timeout=timedelta(seconds=10),
            retry_policy=RetryPolicy(
                initial_interval=timedelta(seconds=1),
                maximum_attempts=3,
            ),
        )
        if not isinstance(result, dict) or not result.get("configured"):
            return None
        return {
            "slots": result.get("slots") or [],
            "source": "house_rules",
            "deposit_cents": int(result.get("deposit_cents") or 0),
            "reminder_minutes": int(result.get("reminder_minutes") or 0),
            "confirm_customer": bool(result.get("confirm_customer", False)),
        }

    def _agent_missing(self, resolved: str | None) -> bool:
        """True when the turn needs a marketplace agent the tenant hasn't
        enabled. A tenant with an EMPTY agents_dir opted out of the
        marketplace model entirely and runs the shipped default chain — we
        don't gate those (backward-compat with pre-marketplace tenants)."""
        return bool(self._installed) and resolved is None

    def _reply_not_enabled(self, slug: str, trace: list[dict[str, Any]]) -> None:
        """Emit the graceful 'this business hasn't enabled X yet' reply and
        finalize the turn."""
        label = _AGENT_LABELS.get(slug, slug)
        say = f"Sorry — this business hasn't enabled {label} yet."
        trace.append({"role": "system", "output": {"note": f"agent {slug!r} not installed"}})
        self._push_reply("system", {"note": f"agent {slug!r} not installed"})
        self._finalize_say(say, None)

    def _synth_role(self, kind: str) -> str:
        """The synthesizer voice for this turn. Booking turns speak through the
        tenant's installed booking agent (restaurant/salon/clinic variants);
        everything else uses the generic synthesizer."""
        if kind in ("book", "query", "confirm", "cancel"):
            booking = _booking_agent(self._installed, self._selected_agent)
            if booking is not None:
                return booking
        return "synthesize_response"

    def _req(self, role: str, inputs: dict[str, Any]) -> dict[str, Any]:
        assert self._input is not None
        return {
            "tenant_id": self._input.tenant_id,
            "user_id": self._input.user_id,
            "session_id": self._input.session_id,
            "role": role,
            "inputs": inputs,
            "force_backend": self._input.force_backend,
        }

    def _push_reply(self, role: str, content: dict[str, Any]) -> None:
        self._reply_seq += 1
        self._replies.append(Reply(seq=self._reply_seq, role=role, content=content))


def _unavailable_say(claimed: dict[str, Any]) -> str:
    """What the customer is told when the model cannot answer: the truth, and
    a way forward when the business has a phone number."""
    say = "Sorry, I can't answer right now. Please try again in a few minutes"
    phone = str(claimed.get("phone") or "")
    if phone:
        return f"{say}, or call {claimed.get('name') or 'the business'} on {phone}."
    return say + "."


def _fallback_reply(
    trace: list[dict[str, Any]], pending: dict[str, Any] | None,
    business_name: str = "",
    unavailable: str = "",
) -> tuple[str, dict[str, Any] | None]:
    """Last-resort reply when the synthesizer doesn't produce a valid output.

    Scans the trace for the dominant signal and emits a hand-shaped say+action.
    This keeps the UX from ever showing a blank turn. On a claimed storefront
    the smalltalk fallback greets AS the business rather than asking which one.
    `unavailable` is set when the synthesizer call itself failed: a turn with
    nothing real to show then says that, instead of greeting.
    """
    last = trace[-1] if trace else None
    if last and last["role"] == "booking_saga":
        out = last["output"]
        if out.get("status") == "confirmed":
            return (
                f"Booked — {out.get('business_name', 'your reservation')} for "
                f"{_human_time(out.get('slot', ''))}.",
                {"kind": "booking_confirmed", **{k: out[k] for k in ("business_name", "slot", "booking_id")}},
            )
        return f"Booking didn't complete: {out.get('note', 'unknown error')}.", {
            "kind": "booking_failed", "reason": out.get("note", ""),
        }
    if last and last["role"] == "check_availability":
        slots = last["output"].get("slots") or []
        if slots and pending:
            return (
                f"{pending.get('business_name', 'That place')} has slots — tap one to book.",
                {"kind": "offer_slots",
                 "business_name": pending.get("business_name", ""),
                 "slots": slots},
            )
    if last and last["role"] == "resolve_business":
        out = last["output"]
        cands = out.get("candidates") or []
        if out.get("needs_disambiguation") and cands:
            return ("I found a few options — which one?", {"kind": "show_candidates", "candidates": cands})
        if not cands:
            return ("I couldn't find a real business matching that. Try a specific name?", None)
    if unavailable:
        return (unavailable, None)
    # smalltalk / classify-only — greet AS the claimed business when there is one.
    if business_name:
        return (f"Welcome to {business_name} — want to book a table?", None)
    return ("Hi! I can help find and book a business. What are you looking for?", None)


_ISO_DT_RE = __import__("re").compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?")

_GEO_RE = __import__("re").compile(
    r"\s*\[@\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\s*$"
)

# Frontend storefront envelope: "[biz:<place_id> agent:<slug>] <user text>".
_ENVELOPE_RE = __import__("re").compile(
    r"^\s*\[biz:(?P<biz>[^\]]*?)\s+agent:(?P<agent>[^\]]+)\]\s*"
)


def _strip_envelope(text: str) -> tuple[str, str | None]:
    """Split a leading "[biz:<place_id> agent:<slug>]" storefront envelope off
    the text. Returns (clean_text, selected_agent_slug|None). Stripping keeps
    the place_id out of the classifier; the agent slug drives which installed
    agent the customer picked so dispatch honors it."""
    if not text:
        return text, None
    m = _ENVELOPE_RE.match(text)
    if not m:
        return text, None
    agent = (m.group("agent") or "").strip() or None
    return text[m.end():], agent


def _business_as_best(business: dict[str, Any]) -> dict[str, Any] | None:
    """Shape a tenant's claimed business into a resolve_business `best_match`.

    Returns None when there is no claimed business (empty dict / no name), so
    the caller falls back to discovery."""
    if not business:
        return None
    name = str(business.get("name") or "").strip()
    if not name:
        return None
    address = str(business.get("address") or business.get("neighborhood") or "")
    return {
        "name": name,
        "category": str(business.get("category") or ""),
        "address": address,
        "neighborhood": str(business.get("neighborhood") or address or ""),
        "platform": str(business.get("platform") or ""),
    }


def _extract_geolocation(text: str) -> tuple[str, dict[str, float] | None]:
    """Strip a trailing "[@lat,lng]" marker off `text` and return the parsed
    coords. Returns (text, None) when the marker is absent or malformed."""
    if not text:
        return text, None
    m = _GEO_RE.search(text)
    if not m:
        return text, None
    try:
        lat = float(m.group(1)); lng = float(m.group(2))
    except ValueError:
        return text, None
    return text[: m.start()].rstrip(), {"lat": lat, "lng": lng}

_ORDINALS = {
    "first": 0, "1st": 0, "one": 0,
    "second": 1, "2nd": 1, "two": 1,
    "third": 2, "3rd": 2, "three": 2,
    "fourth": 3, "4th": 3, "four": 3,
    "fifth": 4, "5th": 4, "five": 4,
    "last": -1,
}


def _expand_ordinal(text: str, candidates: list[dict[str, Any]]) -> str:
    """When the user says "the second one" after we showed a candidate list,
    expand it into a concrete pick the LLM can actually resolve.

    Examples (with 3 candidates Joey's / Ray's / PizzaExpress):
      "the second one"        → "book Ray's"
      "first"                 → "book Joey's"
      "I'll take the last"    → "book PizzaExpress"

    Returns the original text when no candidates remembered, or no ordinal
    detected, or the index is out of range.
    """
    if not candidates:
        return text
    lowered = text.lower()
    tokens = __import__("re").findall(r"[a-zA-Z0-9]+", lowered)
    if not tokens:
        return text
    pick: int | None = None
    for tok in tokens:
        if tok in _ORDINALS:
            pick = _ORDINALS[tok]
            break
    if pick is None:
        return text
    if pick == -1:
        pick = len(candidates) - 1
    if pick < 0 or pick >= len(candidates):
        return text
    name = str(candidates[pick].get("name") or "")
    nb = str(candidates[pick].get("neighborhood") or "")
    if not name:
        return text
    expanded = f"book {name}" + (f" in {nb}" if nb else "")
    return f"{text} (→ {expanded})"


def _pick_slot(user_text: str, offered: list[str]) -> str:
    """Honor the user's chosen slot. Frontend buttons send the ISO datetime
    inline ("yes book 2026-06-22T19:30:00") — match the longest ISO prefix
    in the user message against the offered list. Default to offered[0]
    when nothing matches (handles plain "yes" / "confirm")."""
    if not offered:
        return ""
    match = _ISO_DT_RE.search(user_text or "")
    if not match:
        return offered[0]
    requested = match.group(0)
    # Allow either "2026-06-22T19:30" or full "...:00" — match by prefix.
    for s in offered:
        if s.startswith(requested) or requested.startswith(s):
            return s
    return offered[0]


def _human_time(iso: str) -> str:
    # Best-effort cosmetic — Workflow code is deterministic so we don't
    # call datetime parsing helpers that touch tzinfo. Plain string slice.
    if "T" in iso:
        date, t = iso.split("T", 1)
        return f"{date} at {t[:5]}"
    return iso
