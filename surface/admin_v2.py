"""Admin v2 — bookings, sessions, users, marketplace, installed agents.

Additive layer on top of surface/admin.py. Shapes match the typed
frontend client at web/src/lib/api/admin-v2.ts. All routes gated by
`require_tenant_access`: admin bearer OR the owning merchant's
`plnt_onboard` session cookie (slice 6).

Data sources (all per-tenant, on-disk — no Temporal round-trips):
  bookings   — workflows/bookings_store.py (chat confirm-and-book path)
               merged with services/orders_store.py (multi-service cart path)
  sessions   — tenancy/audit.py events grouped by session_id
  agents     — the tenant's agents_dir bundles (slice-2 install semantics:
               `<slug>@<version>/` dirs, `disabled` marker, `.trash/`,
               `.reload` cache-bust marker consumed by microagents/loader.py)
  catalog    — marketplace/catalog.json (versioned in git)
"""
from __future__ import annotations

import json
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field, field_validator

from surface.auth_deps import require_admin_or_merchant, require_tenant_access


_WEEK_SECONDS = 7 * 24 * 3600


# ─────────────────────────────────────────────────────────── helpers


def _session_status(last_ts: float) -> str:
    """Map last-activity age to the SessionStatus enum."""
    age = time.time() - last_ts
    if age < 5 * 60:
        return "active"
    if age < 60 * 60:
        return "idle"
    return "closed"


def _ledger_to_booking(b) -> dict[str, Any]:
    # user_contact carries the user_id when the chat path had no explicit
    # contact (workflows/session.py falls back to user_id).
    return {
        "booking_id": b.booking_id,
        "user_id": b.user_contact,
        "business_id": b.business_id,
        "slot": b.slot,
        "status": b.status,
        "idempotency_key": b.idempotency_key,
        "created_at": b.created_at,
        # Fidelity — what the merchant needs to prep. None when not captured.
        "party_size": b.party_size,
        "customer_name": b.customer_name,
        "customer_email": b.customer_email,
        "customer_phone": b.customer_phone,
        "vertical": b.vertical,
        # What the customer told the business (answers to the page's questions).
        "notes": b.notes,
        # No-show protection — drives the console's Deposit column.
        "deposit_cents": b.deposit_cents,
        "payment_status": b.payment_status,
        "currency": b.currency,
        "came": b.came_at is not None,
    }


def _order_to_booking(order) -> dict[str, Any]:
    slot_iso = f"{order.date}T{order.slot}:00"
    return {
        "booking_id": order.order_id,
        "user_id": order.user_id,
        "business_id": order.place_id,
        "slot": slot_iso,
        "status": order.status,
        "idempotency_key": order.idempotency_key,
        "created_at": order.created_at,
        "party_size": None,
        "customer_name": None,
        "customer_email": None,
        "customer_phone": None,
        "vertical": None,
        "notes": None,
        "deposit_cents": None,
        "payment_status": None,
        "currency": None,
        "came": False,
    }


def _all_bookings(
    tid: str,
    status_: str | None = None,
    user_id: str | None = None,
    since: float | None = None,
) -> list[dict[str, Any]]:
    """Both booking ledgers merged, newest first. Filters applied in SQL."""
    from workflows.bookings_store import bookings_for
    from services.orders_store import orders_for

    ledger, _ = bookings_for(tid).list_all(
        status=status_, user_id=user_id, since=since, limit=None,
    )
    orders, _ = orders_for(tid).list_all(
        status=status_, user_id=user_id, since=since, limit=None,
    )
    rows = [_ledger_to_booking(b) for b in ledger] + [_order_to_booking(o) for o in orders]
    rows.sort(key=lambda r: float(r["created_at"]), reverse=True)
    return rows


def _people(tid: str) -> dict[str, dict[str, str]]:
    """What the business knows each customer by: the name, email and phone
    number they gave with a booking, the newest booking first. A visitor who only chatted is not
    in it. The user id itself is a browser's random id and is never a name."""
    out: dict[str, dict[str, str]] = {}
    for b in _all_bookings(tid):
        who = out.setdefault(str(b["user_id"] or ""), {"name": "", "email": "", "phone": ""})
        who["name"] = who["name"] or str(b.get("customer_name") or "")
        who["email"] = who["email"] or str(b.get("customer_email") or "")
        who["phone"] = who["phone"] or str(b.get("customer_phone") or "")
    out.pop("", None)
    return out


def _aggregate_sessions(tid: str, user_filter: str | None = None) -> list[dict[str, Any]]:
    from tenancy.audit import read_events

    people = _people(tid)
    by_sid: dict[str, dict[str, Any]] = {}
    for evt in read_events(tid):
        sid = evt.get("session_id")
        if not sid:
            continue
        uid = str(evt.get("user_id") or "")
        if user_filter and uid != user_filter:
            continue
        ts = evt.get("ts")
        if not isinstance(ts, (int, float)):
            continue
        row = by_sid.setdefault(str(sid), {
            "session_id": str(sid),
            "user_id": uid,
            "business_id": None,
            "message_count": 0,
            "preview": "",
            "last_message_at": float(ts),
            "started_at": float(ts),
        })
        # A message is something the customer or the agent said. The steps an
        # agent takes in between are logged under the same chat and are not.
        spoke = _transcript_role(str(evt.get("role") or ""))
        if spoke != "system":
            row["message_count"] = int(row["message_count"]) + 1
        if spoke == "user" and evt.get("text") and float(ts) >= float(row["last_message_at"]):
            row["preview"] = str(evt["text"])
        row["last_message_at"] = max(float(row["last_message_at"]), float(ts))
        row["started_at"] = min(float(row["started_at"]), float(ts))
        if uid and not row["user_id"]:
            row["user_id"] = uid

    out: list[dict[str, Any]] = []
    for row in by_sid.values():
        row["status"] = _session_status(float(row["last_message_at"]))
        row.update(people.get(str(row["user_id"]), {"name": "", "email": "", "phone": ""}))
        out.append(row)
    out.sort(key=lambda r: float(r["last_message_at"]), reverse=True)
    return out


# ─────────────────────────────────────────────────────────── overview


def _slot_date(slot: str) -> str | None:
    """UTC calendar date (YYYY-MM-DD) of a booking slot's ISO datetime."""
    if not slot:
        return None
    return slot.split("T", 1)[0] if "T" in slot else slot[:10] or None


def _agents_overview(tid: str, since: float) -> list[dict[str, Any]]:
    """Installed+enabled agents with a 7-day chat count.

    chats_7d = distinct audit sessions where role == slug in the window
    (an installed bundle's slug IS the role the loader serves it under, so
    audit rows with that role are the agent's real conversations)."""
    from microagents.loader import installed_enabled_slugs
    from tenancy.audit import read_events

    slugs = installed_enabled_slugs(tid)
    sessions_by_role: dict[str, set[str]] = {}
    for evt in read_events(tid):
        ts = evt.get("ts")
        if not isinstance(ts, (int, float)) or float(ts) < since:
            continue
        role = str(evt.get("role") or "")
        sid = evt.get("session_id")
        if role and sid:
            sessions_by_role.setdefault(role, set()).add(str(sid))

    out: list[dict[str, Any]] = []
    for slug in slugs:
        entry = _catalog_entry(slug) or {}
        out.append({
            "slug": slug,
            "display_name": str(entry.get("display_name") or slug),
            "chats_7d": len(sessions_by_role.get(slug, set())),
            "enabled": True,
        })
    return out


def _needs_attention(tid: str, since: float) -> list[dict[str, Any]]:
    """Honest attention signals only.

    A booking the saga rolled back lands in the ledger as `cancelled` with a
    `compensation:` reason — that IS a real "failed to notify" event, so we
    surface it. We don't invent categories we can't compute truthfully."""
    from workflows.bookings_store import bookings_for

    rows, _ = bookings_for(tid).list_all(status="cancelled", since=since)
    out: list[dict[str, Any]] = []
    for b in rows:
        reason = b.cancel_reason or ""
        if reason.startswith("compensation:"):
            out.append({
                "kind": "booking_failed",
                "detail": f"Booking {b.booking_id} rolled back: {reason}",
                "ts": (b.cancelled_at or b.created_at),
            })
    out.sort(key=lambda r: float(r["ts"]), reverse=True)
    return out


def _totals_7d(tid: str, since: float) -> dict[str, int]:
    """Distinct conversations + users from audit, bookings created, in 7d."""
    from tenancy.audit import read_events

    sessions: set[str] = set()
    users: set[str] = set()
    for evt in read_events(tid):
        ts = evt.get("ts")
        if not isinstance(ts, (int, float)) or float(ts) < since:
            continue
        sid = evt.get("session_id")
        if sid:
            sessions.add(str(sid))
        uid = evt.get("user_id")
        if uid:
            users.add(str(uid))

    week = _all_bookings(tid, since=since)
    # Deposits actually captured (paid), not merely requested — the number a
    # merchant reads as "no-show protection collected this week".
    deposits_cents = sum(
        int(b.get("deposit_cents") or 0)
        for b in week
        if b.get("payment_status") == "paid"
    )
    return {
        "conversations_7d": len(sessions),
        "bookings_7d": len(week),
        "users_7d": len(users),
        "deposits_7d_cents": deposits_cents,
    }


def _today_overview(tid: str, today_iso: str) -> dict[str, Any]:
    """Confirmed bookings whose slot falls on the business's own date today."""
    rows = [
        b for b in _all_bookings(tid, status_="confirmed")
        if _slot_date(str(b["slot"])) == today_iso
    ]
    # party size is not persisted on either ledger, so it is reported as
    # null rather than fabricated. The frontend renders it when present.
    bookings = [
        {
            "time": str(b["slot"]),
            "user": str(b["user_id"] or ""),
            "party": None,
            "status": str(b["status"]),
        }
        for b in rows
    ]
    bookings.sort(key=lambda r: r["time"])

    next_booking: dict[str, Any] | None = None
    if bookings:
        first = bookings[0]
        next_booking = {
            "time": first["time"],
            "party": first["party"],
            "name": first["user"],
        }
    return {
        "bookings_count": len(bookings),
        "next_booking": next_booking,
        "bookings": bookings,
    }


# ─────────────────────────────────────────────────────────── admin router


# Every route here is /tenants/{tid}/… — the gate admits the admin bearer
# OR the merchant whose onboard-session email owns tenant {tid}.
router = APIRouter(
    prefix="/v1/admin", dependencies=[Depends(require_tenant_access)], tags=["admin_v2"],
)


@router.get("/tenants/{tid}/bookings")
def list_bookings(
    tid: str,
    status_: str | None = Query(default=None, alias="status"),
    user_id: str | None = None,
    since: float | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    rows = _all_bookings(tid, status_=status_, user_id=user_id, since=since)
    total = len(rows)
    if limit is not None:
        rows = rows[:limit]
    return {"bookings": rows, "total": total}


_SLOT_RE = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$"
_FULL = "That time is full, or has passed. Pick another."


class BookingAdd(BaseModel):
    """A booking the business takes itself: someone rang, or walked in."""
    slot: str = Field(pattern=_SLOT_RE)
    name: str = Field(min_length=1, max_length=80)
    phone: str = ""
    service: str = Field(default="", max_length=80)
    note: str = Field(default="", max_length=300)
    party_size: int = Field(default=0, ge=0, le=99)


class BookingMove(BaseModel):
    slot: str = Field(pattern=_SLOT_RE)


class BookingNoShow(BaseModel):
    no_show: bool


class BookingVisit(BaseModel):
    """How a visit went: came, did not come, or "" for not marked yet."""
    outcome: Literal["came", "no_show", ""]


def _standing_booking(tid: str, bid: str):
    from workflows.bookings_store import bookings_for

    b = bookings_for(tid).get(bid)
    if b is None:
        raise HTTPException(404, "booking not found")
    return b


@router.post("/tenants/{tid}/bookings", status_code=201)
def add_booking(tid: str, body: BookingAdd) -> dict[str, Any]:
    """Write a booking the business took itself into the same ledger as the
    ones customers make, so the time is no longer offered to anyone else."""
    import secrets
    from surface.admin import _load_meta
    from tenancy import page
    from workflows.activities import booking_slugs, slot_capacity
    from workflows.bookings_store import SlotFull, bookings_for
    from workflows.saga_booking import deterministic_booking_id

    if _load_meta(tid) is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(422, "a booking needs the customer's name")
    phone = ""
    if body.phone.strip():
        try:
            phone = page.booking_phone(body.phone)
        except page.PageError as e:
            raise HTTPException(422, str(e)) from e
    service, note = " ".join(body.service.split()), " ".join(body.note.split())
    key = f"owner:{secrets.token_hex(8)}"
    booking_id = deterministic_booking_id(key)
    slugs = booking_slugs(tid)
    try:
        bookings_for(tid).upsert_confirmed(
            idempotency_key=key, booking_id=booking_id, business_id=tid, slot=body.slot,
            # One customer per phone number: the same caller is the same person.
            user_contact=f"tel:{phone}" if phone else f"walkin:{booking_id}",
            party_size=body.party_size or None, customer_name=name, customer_phone=phone or None,
            notes="\n".join(filter(None, [f"For: {service}" if service else "", note])) or None,
            vertical=str((_catalog_entry(slugs[0]) or {}).get("vertical") or "").split(",")[0] if slugs else None,
            capacity=slot_capacity(tid, body.slot, owner=True),
        )
    except SlotFull as e:
        raise HTTPException(409, _FULL) from e
    return _ledger_to_booking(bookings_for(tid).get(booking_id))


@router.post("/tenants/{tid}/bookings/{bid}/cancel")
def cancel_booking(tid: str, bid: str) -> dict[str, Any]:
    """Cancel a booking as the business. A paid deposit goes back to the
    customer, and they are told by email when the business has one for them."""
    from surface.reservations import cancel_booking as cancel

    return cancel(tid, _standing_booking(tid, bid), by="business")


async def move_to(tid: str, b, slot: str, *, owner: bool) -> str:
    """Move a standing booking to a free time and set its reminder again for
    the new time. The owner's Move and the customer's Change time both come
    through here; each tells the other side in its own way. Returns the
    business's name for that message."""
    from surface.payments import schedule_reminder
    from surface.reservations import _business_name
    from workflows.activities import booking_slugs, day_slots, slot_capacity
    from workflows.bookings_store import SlotFull, bookings_for

    try:
        moved = bookings_for(tid).move(b.booking_id, slot, capacity=slot_capacity(tid, slot, owner=owner))
    except SlotFull as e:
        raise HTTPException(409, _FULL) from e
    if moved == "not_standing":
        raise HTTPException(409, "A cancelled booking cannot be moved.")
    name = b.business_name or _business_name(tid)
    slugs = booking_slugs(tid)
    minutes = b.reminder_minutes or (day_slots(tid, slugs[0], slot[:10])["reminder_minutes"] if slugs else 0)
    if minutes and b.status == "confirmed":
        await schedule_reminder(tid, b.booking_id, slot, int(minutes), name)
    return name


@router.post("/tenants/{tid}/bookings/{bid}/move")
async def move_booking(tid: str, bid: str, body: BookingMove) -> dict[str, Any]:
    """Move a booking to another time that is free. The customer is told by
    email, and their reminder is set again for the new time."""
    from services import email
    from workflows.activities import _fmt_slot
    from workflows.bookings_store import bookings_for

    b = _standing_booking(tid, bid)
    name = await move_to(tid, b, body.slot, owner=True)
    if b.customer_email and body.slot != b.slot:
        email.send_email(
            to=b.customer_email,
            subject=f"Your booking at {name} has moved",
            body=(f"{name} has moved your booking from {_fmt_slot(b.slot)} to {_fmt_slot(body.slot)}.\n\n"
                  "If the new time does not suit you, reply to them or cancel from their page."),
        )
    return _ledger_to_booking(bookings_for(tid).get(bid))


@router.post("/tenants/{tid}/bookings/{bid}/visit")
def mark_visit(tid: str, bid: str, body: BookingVisit) -> dict[str, Any]:
    """Mark that the customer came or did not come, or take the mark back."""
    from tenancy import clock
    from workflows.bookings_store import bookings_for

    b = _standing_booking(tid, bid)
    if body.outcome and b.slot > clock.now_iso(tid):
        raise HTTPException(409, "This booking has not happened yet.")
    if bookings_for(tid).mark_visit(bid, body.outcome) == "not_standing":
        raise HTTPException(409, "Only a confirmed booking can be marked.")
    return _ledger_to_booking(bookings_for(tid).get(bid))


@router.post("/tenants/{tid}/bookings/{bid}/no-show")
def mark_no_show(tid: str, bid: str, body: BookingNoShow) -> dict[str, Any]:
    """The older switch for a no show, kept for the console until it goes."""
    return mark_visit(tid, bid, BookingVisit(outcome="no_show" if body.no_show else ""))


@router.get("/tenants/{tid}/sessions")
def list_sessions(
    tid: str,
    user_id: str | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    sessions = _aggregate_sessions(tid, user_filter=user_id)
    total = len(sessions)
    if limit is not None:
        sessions = sessions[:limit]
    return {"sessions": sessions, "total": total}


# Micro-agent roles whose persisted `text` is a synthesized user-facing reply.
_SAY_ROLES = {
    "synthesize_response", "booking-restaurant", "booking-salon",
    "intake-clinic", "booking-appointments", "enquiry-generic",
}


def _transcript_role(evt_role: str) -> str:
    """Map the audit event's micro-agent role to a conversation role.

    classify_intent carried the raw user message → user; the synth/enquiry
    roles carried the say → agent."""
    if evt_role == "classify_intent":
        return "user"
    if evt_role in _SAY_ROLES:
        return "agent"
    return "system"


@router.get("/tenants/{tid}/sessions/{sid}/transcript")
def get_transcript(tid: str, sid: str) -> dict[str, Any]:
    """The real conversation for a session: user / agent / system turns with
    their text, plus the tenant's business name. Reads the audit log, where
    conversation text is persisted alongside each micro-agent event."""
    from surface.admin import _load_meta
    from tenancy.audit import read_events

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    business = meta.get("business") if isinstance(meta.get("business"), dict) else {}

    turns: list[dict[str, Any]] = []
    for evt in read_events(tid):
        if str(evt.get("session_id") or "") != sid:
            continue
        ts = evt.get("ts")
        text = str(evt.get("text") or "")
        if not text or not isinstance(ts, (int, float)):
            continue
        turns.append({
            "role": _transcript_role(str(evt.get("role") or "")),
            "text": text,
            "ts": float(ts),
        })
    # What the owner wrote in it, and the question still waiting there, if any.
    from tenancy.asks import events, waiting

    for e in events(tid):
        if e.get("kind") == "reply" and e.get("session_id") == sid:
            turns.append({"role": "owner", "text": str(e.get("text") or ""), "ts": float(e.get("ts") or 0)})
    turns.sort(key=lambda t: t["ts"])
    open_ask = next((w for w in waiting(tid) if w.get("session_id") == sid), None)
    return {
        "business": {"name": str(business.get("name") or meta.get("display_name") or tid)},
        "transcript": turns,
        "waiting": _ask_view(open_ask),
    }


def _ask_view(ask: dict[str, Any] | None) -> dict[str, Any] | None:
    return {"id": ask["id"], "text": ask["text"], "ts": ask["ts"]} if ask else None


@router.get("/tenants/{tid}/chats")
def list_chats(tid: str) -> dict[str, Any]:
    """Every chat, newest first, with the owner's own replies counted in, and
    in each the question that waits for the owner's answer, if one does."""
    from tenancy.asks import events, waiting

    chats = _aggregate_sessions(tid)
    by_sid = {c["session_id"]: c for c in chats}
    for e in events(tid):
        c = by_sid.get(str(e.get("session_id") or ""))
        if c is not None and e.get("kind") == "reply" and float(e.get("ts") or 0) >= float(c["last_message_at"]):
            c["preview"], c["last_message_at"] = str(e.get("text") or ""), float(e["ts"])
    open_asks = waiting(tid)
    first_open: dict[str, dict[str, Any]] = {}
    for w in open_asks:
        first_open.setdefault(str(w.get("session_id") or ""), w)
    for c in chats:
        c["waiting"] = _ask_view(first_open.get(c["session_id"]))
    chats.sort(key=lambda c: float(c["last_message_at"]), reverse=True)
    return {"chats": chats, "waiting_count": len(open_asks)}


class ChatReply(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    # When the reply answers a waiting question, also put it in the page's
    # questions, so the helper answers it the next time.
    keep: bool = True


@router.post("/tenants/{tid}/sessions/{sid}/reply")
def reply_in_chat(tid: str, sid: str, body: ChatReply) -> dict[str, Any]:
    """The owner writes in a chat. It reaches the customer's own chat, and
    answers the oldest question there that waits, if one does."""
    from surface.admin import _load_meta, _save_meta
    from tenancy.asks import reply, waiting

    text = body.text.strip()
    if not text:
        raise HTTPException(422, "Write something to send.")
    open_ask = next((w for w in waiting(tid) if w.get("session_id") == sid), None)
    user_id = str(open_ask["user_id"]) if open_ask else next(
        (str(c["user_id"]) for c in _aggregate_sessions(tid) if c["session_id"] == sid), "",
    )
    if not user_id:
        raise HTTPException(404, "chat not found")
    sent = reply(tid, sid, user_id, text, ask_id=open_ask["id"] if open_ask else "")
    kept = False
    if open_ask and body.keep:
        meta = _load_meta(tid)
        if meta is not None:
            q = str(open_ask["text"])
            faqs = [f for f in meta.get("faqs") or []
                    if isinstance(f, dict) and str(f.get("q", "")).strip().lower() != q.lower()]
            meta["faqs"] = faqs + [{"q": q, "a": text}]
            _save_meta(tid, meta)
            kept = True
    return {"reply": sent, "answered": open_ask["id"] if open_ask else None, "kept": kept}


@router.get("/tenants/{tid}/overview")
def get_overview(tid: str) -> dict[str, Any]:
    """Merchant home aggregates, computed from real per-tenant data.

    A fresh tenant returns zeros/empty lists (the frontend renders empty
    states); an unknown tenant 404s."""
    from surface.admin import _load_meta
    from tenancy import clock

    if _load_meta(tid) is None:
        raise HTTPException(404, f"tenant {tid!r} not found")

    since = time.time() - _WEEK_SECONDS
    today_iso = clock.now(tid).date().isoformat()
    return {
        "today": _today_overview(tid, today_iso),
        "agents": _agents_overview(tid, since),
        "needs_attention": _needs_attention(tid, since),
        "totals": _totals_7d(tid, since),
    }


# ─────────────────────────────────────────────────────────── stats


def _service_of(notes: str | None) -> str:
    """The service a booking was for: the "For: ..." line the page's booking
    screen writes into its notes. Empty when there is none."""
    for line in (notes or "").splitlines():
        if line.startswith("For: "):
            return line[5:].strip()
    return ""


@router.get("/tenants/{tid}/stats")
def get_stats(
    tid: str, days: int = 30, range_: int = Query(default=0, alias="range"),
) -> dict[str, Any]:
    """The numbers on the owner's dashboard, for the last `days` days ending
    today: per day series (page views, bookings made, chats started, people
    who did not come), this week against the week before, what customers
    pressed on the page, the next bookings, the services booked most, and how
    many questions the helper answered. `range` narrows the services, the
    presses (`taps_range`) and the questions to the last so many days.

    Days are the business's own calendar days. A tenant with nothing yet
    gets zeros and empty lists, never an error."""
    from datetime import timedelta
    from surface.admin import _load_meta
    from tenancy import clock, stats
    from workflows.bookings_store import bookings_for

    if _load_meta(tid) is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    days = max(14, min(int(days), 90))
    within = max(1, min(int(range_ or days), days))
    zone = clock.zone(tid)
    today = clock.now(tid).date()
    span = [(today - timedelta(days=n)).isoformat() for n in range(days - 1, -1, -1)]
    index = {d: i for i, d in enumerate(span)}

    def day_of(ts: float) -> str:
        return datetime.fromtimestamp(float(ts), zone).date().isoformat()

    counted = stats.daily(tid, span[0])
    views = [counted.get(d, {}).get("view", 0) for d in span]
    taps_by_day = [sum(n for k, n in counted.get(d, {}).items() if k != "view") for d in span]

    since_ts = datetime.combine(today - timedelta(days=days - 1), datetime.min.time(), zone).timestamp()
    ledger, _ = bookings_for(tid).list_all(since=since_ts)
    made = [0] * days
    services: dict[str, int] = {}
    people_by_day: list[set[str]] = [set() for _ in span]
    for b in ledger:
        i = index.get(day_of(b.created_at))
        if i is None:
            continue
        made[i] += 1
        if b.user_contact:
            people_by_day[i].add(b.user_contact)
        service = _service_of(b.notes)
        if service and b.status != "cancelled" and i >= days - within:
            services[service] = services.get(service, 0) + 1
    # Did not come, on the day of the visit.
    missed = [0] * days
    for b in bookings_for(tid).list_all(status="no_show")[0]:
        i = index.get(b.slot[:10])
        if i is not None:
            missed[i] += 1

    chats = [0] * days
    for s in _aggregate_sessions(tid):
        i = index.get(day_of(s["started_at"]))
        if i is None:
            continue
        chats[i] += 1
        if s.get("user_id"):
            people_by_day[i].add(str(s["user_id"]))

    def week(series: list[int], back: int) -> int:
        """The sum of a 7 day window ending `back` days before today."""
        end = days - back
        return sum(series[max(0, end - 7):end])

    def people(back: int) -> int:
        end = days - back
        return len(set().union(*people_by_day[max(0, end - 7):end]))

    week_keys = {k: sum(counted.get(d, {}).get(k, 0) for d in span[-7:]) for k in stats.KINDS if k != "view"}
    range_keys = {k: sum(counted.get(d, {}).get(k, 0) for d in span[-within:]) for k in stats.KINDS if k != "view"}

    # Questions to the helper in the range, and those it handed to the owner.
    from tenancy.asks import events as ask_events
    from tenancy.asks import waiting
    from tenancy.audit import read_events

    from_ts = datetime.combine(today - timedelta(days=within - 1), datetime.min.time(), zone).timestamp()
    asked = sum(1 for e in read_events(tid)
                if e.get("role") == "enquiry-generic" and e.get("status") == "ok"
                and float(e.get("ts") or 0) >= from_ts)
    handed = sum(1 for e in ask_events(tid)
                 if e.get("kind") == "asked" and float(e.get("ts") or 0) >= from_ts)

    now_iso = clock.now_iso(tid)
    holding, _ = bookings_for(tid).list_all()
    upcoming = sorted(
        (b for b in holding if b.status in ("confirmed", "pending_payment") and b.slot >= now_iso),
        key=lambda b: b.slot,
    )
    return {
        "days": span,
        "views": views,
        "bookings": made,
        "chats": chats,
        "no_shows": missed,
        "this_week": {"views": week(views, 0), "taps": week(taps_by_day, 0), "bookings": week(made, 0),
                      "chats": week(chats, 0), "customers": people(0)},
        "last_week": {"views": week(views, 7), "taps": week(taps_by_day, 7), "bookings": week(made, 7),
                      "chats": week(chats, 7), "customers": people(7)},
        # What customers pressed on the page in the last 7 days, by button.
        "taps": week_keys,
        "taps_range": range_keys,
        "questions": {"asked": max(asked, handed), "handed_on": handed, "waiting": len(waiting(tid))},
        "upcoming_total": len(upcoming),
        "upcoming": [{
            "booking_id": b.booking_id,
            "slot": b.slot,
            "name": b.customer_name or b.customer_email or "",
            "service": _service_of(b.notes),
            "status": b.status,
        } for b in upcoming[:8]],
        "top_services": [{"name": k, "count": v}
                         for k, v in sorted(services.items(), key=lambda kv: (-kv[1], kv[0]))[:6]],
    }


# ─────────────────────────────────────────────────────────── business


class BusinessPatch(BaseModel):
    lat: float | None = None
    lng: float | None = None
    address: str | None = None
    name: str | None = None
    category: str | None = None
    phone: str | None = None
    website: str | None = None
    summary: str | None = None
    price_level: str | None = None
    hours: dict[str, Any] | None = None
    # The time zone its booking times are in ("Asia/Kolkata").
    tz: str | None = None
    # Days it is closed and takes no bookings ("2026-12-25").
    closed_dates: list[str] | None = None
    # A day it is open but takes no more bookings ("2026-12-30"); "" takes
    # bookings again.
    paused_on: str | None = None
    # The week's opening hours as an owner sets them: day → [[from, until]],
    # times as "HH:MM". Kept on the profile in Google's shape (`hours`).
    open_hours: dict[str, list[list[str]]] | None = None

    @field_validator("open_hours")
    @classmethod
    def _a_week_that_makes_sense(cls, v: dict[str, list[list[str]]] | None) -> dict[str, list[list[str]]] | None:
        import re

        if v is None:
            return v
        for day, spans in v.items():
            if day not in ("mon", "tue", "wed", "thu", "fri", "sat", "sun"):
                raise ValueError(f"{day!r} is not a day of the week")
            if len(spans) > 4:
                raise ValueError("too many opening times in one day")
            last_end = ""
            for span in sorted(spans):
                if len(span) != 2 or not all(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", t) for t in span):
                    raise ValueError("times are written like 09:30")
                if span[0] >= span[1]:
                    raise ValueError("a day must close after it opens")
                if span[0] < last_end:
                    raise ValueError("two opening times in one day overlap")
                last_end = span[1]
        return v

    @field_validator("tz")
    @classmethod
    def _known_zone(cls, v: str | None) -> str | None:
        from tenancy import clock

        if v is not None and not clock.valid_tz(v):
            raise ValueError("not a time zone, for example Asia/Kolkata")
        return v

    @field_validator("closed_dates")
    @classmethod
    def _real_days(cls, v: list[str] | None) -> list[str] | None:
        from datetime import date

        if v is None:
            return v
        if len(v) > 366:
            raise ValueError("too many days")
        for d in v:
            date.fromisoformat(d)  # raises ValueError on anything that is not a day
        return sorted(set(v))

    @field_validator("paused_on")
    @classmethod
    def _a_day_or_none(cls, v: str | None) -> str | None:
        from datetime import date

        if v:
            date.fromisoformat(v)
        return v


# Merchant-editable profile fields (the Google-owned rating/photos are never
# stored, so they're not patchable here).
_BUSINESS_PATCH_FIELDS = (
    "lat", "lng", "address", "name", "category",
    "phone", "website", "summary", "price_level", "hours", "tz", "closed_dates",
    "paused_on",
)


@router.get("/tenants/{tid}/business")
def get_business(tid: str) -> dict[str, Any]:
    """The tenant's merchant-editable business record (Settings → profile).
    Returns the stored seed fields only — Google-owned rating/photos are never
    stored and are fetched live by the public storefront, not here."""
    from surface.admin import _load_meta

    from surface.onboard import verification_status
    from tenancy import clock
    from tenancy.page import kind_of
    from workflows.activities import _hours_from_profile, closed_dates

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    return {
        "name": biz.get("name") or meta.get("display_name") or tid,
        "address": biz.get("address"),
        "lat": biz.get("lat"),
        "lng": biz.get("lng"),
        "category": biz.get("category"),
        # What the category makes it (restaurant, clinic, salon, ...), which
        # decides the agents it is offered.
        "kind": kind_of(meta),
        "phone": biz.get("phone"),
        "website": biz.get("website"),
        "summary": biz.get("summary"),
        "price_level": biz.get("price_level"),
        "hours": biz.get("hours"),
        # The same hours as an owner edits them: day → [[from, until]].
        "open_hours": _hours_from_profile(biz),
        "tz": clock.zone_of(meta).key,
        "closed_dates": closed_dates(biz),
        "paused_on": biz.get("paused_on") or "",
        # Go-live gate: a claimed business is a draft until the merchant
        # publishes it. Only published tenants appear in public map discovery.
        "published": bool(meta.get("published")),
        "owner_email": meta.get("owner_email"),
        # Ownership proof gate — publishing is blocked until this is "verified".
        "verification": verification_status(meta),
    }


class FaqItem(BaseModel):
    q: str
    a: str


class FaqsPut(BaseModel):
    faqs: list[FaqItem]


@router.get("/tenants/{tid}/faqs")
def get_faqs(tid: str) -> dict[str, Any]:
    """The merchant's curated Q&A bank — powers suggestion chips + grounds the
    enquiry agent."""
    from surface.admin import _load_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    faqs = meta.get("faqs")
    return {"faqs": faqs if isinstance(faqs, list) else []}


@router.put("/tenants/{tid}/faqs")
def put_faqs(tid: str, body: FaqsPut) -> dict[str, Any]:
    """Replace the whole Q&A bank. Blank q/a pairs are dropped."""
    from surface.admin import _load_meta, _save_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    cleaned = [{"q": f.q.strip(), "a": f.a.strip()} for f in body.faqs
               if f.q.strip() and f.a.strip()]
    meta["faqs"] = cleaned
    _save_meta(tid, meta)
    return {"faqs": cleaned}


# ─────────────────────────────────────────────────────────── page


class PageOps(BaseModel):
    # The page version these changes were made against.
    version: int
    ops: list[dict[str, Any]]


# Read, check the version, write: one request at a time, or two changes made
# against the same version would both pass the check.
_PAGE_LOCK = threading.Lock()


@router.get("/tenants/{tid}/page")
def get_page(tid: str) -> dict[str, Any]:
    """The business page as its owner edits it, with the list of what a page
    may hold (section kinds, button kinds, sign colours)."""
    from surface.admin import _load_meta
    from tenancy import page

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    return {"page": page.view(meta), "registry": page.registry()}


@router.post("/tenants/{tid}/page/ops")
def post_page_ops(tid: str, body: PageOps) -> dict[str, Any]:
    """Change the page. All of `ops` apply or none do: 422 names the change
    that was refused, 409 means the page moved on since `version`."""
    from surface.admin import _load_meta, _save_meta
    from tenancy import page

    with _PAGE_LOCK:
        meta = _load_meta(tid)
        if meta is None:
            raise HTTPException(404, f"tenant {tid!r} not found")
        try:
            meta = page.apply_ops(meta, body.ops, body.version)
        except page.PageStale as e:
            raise HTTPException(409, str(e))
        except page.PageError as e:
            raise HTTPException(422, str(e))
        _save_meta(tid, meta)
    return {"page": page.view(meta)}


class HelperTurn(BaseModel):
    who: str
    text: str


class HelperAsk(BaseModel):
    message: str
    history: list[HelperTurn] = []


def _helper_reply(tid: str, meta: dict[str, Any], body: HelperAsk, refused: str = "") -> dict[str, Any]:
    """One call to the page-helper skill: its `{say, ops}`, or {} when the
    model gave nothing back."""
    from microagents.agent_loop import run_skill
    from microagents.loader import load_skill
    from tenancy import page
    from tenancy.context import TenantContext

    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    current = page.view(meta)
    result = run_skill(
        load_skill("page-helper"),
        ctx=TenantContext(tid, "owner", "page-helper"),
        inputs={
            "message": body.message.strip()[:1000],
            "page": {k: current[k] for k in ("sign", "actions", "sections")},
            "kinds": page.registry(),
            "business": {"name": biz.get("name"), "category": biz.get("category")},
            "history": [{"who": t.who[:10], "text": t.text[:500]} for t in body.history[-8:]],
            "refused": refused,
        },
    )
    return result.output if isinstance(result.output, dict) and not result.error else {}


@router.post("/tenants/{tid}/page/helper")
def ask_page_helper(tid: str, body: HelperAsk) -> dict[str, Any]:
    """Ask the helper for a change to the page, in the owner's own words.

    Nothing is saved here. The answer is the helper's reply and, when it has a
    change to offer, a proposal: the operations, the page version they were
    checked against, and one plain line per operation written by this server
    from the operations themselves. The owner applies it through
    `POST .../page/ops`, the same door the editor uses.

    A proposal the page would refuse never reaches the owner: the helper gets
    the reason and one more try, and after that the owner is told why.
    """
    from surface.admin import _load_meta
    from tenancy import page

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    if not body.message.strip():
        raise HTTPException(422, "say what you would like to change")
    version = page.view(meta)["version"]

    refused = ""
    for _ in range(2):
        out = _helper_reply(tid, meta, body, refused)
        if not out:
            raise HTTPException(503, "The helper cannot answer right now. You can still make the change by hand.")
        say = str(out.get("say") or "").strip()
        ops = out.get("ops") if isinstance(out.get("ops"), list) else []
        if not ops:
            return {"say": say or "Tell me what you would like to change on your page.", "proposal": None}
        try:
            after = page.apply_ops(meta, ops, version)
        except page.PageError as e:
            refused = str(e)
            continue
        if _unchanged(page.view(meta), page.view(after)):
            refused = "that leaves the page as it is"
            continue
        return {"say": say or "Here is what I would change.",
                "proposal": {"version": version, "ops": ops, "changes": page.describe_ops(meta, ops)}}
    return {
        "say": f"I could not turn that into a change your page can take ({refused}). "
               "Try saying it another way, or make the change by hand.",
        "proposal": None,
    }


def _unchanged(before: dict[str, Any], after: dict[str, Any]) -> bool:
    """The same page, whatever its version number says."""
    return {**before, "version": 0} == {**after, "version": 0}


class PublishPatch(BaseModel):
    published: bool


@router.patch("/tenants/{tid}/publish")
def set_published(tid: str, body: PublishPatch) -> dict[str, Any]:
    """Publish (go live on the map) or unpublish a tenant. Publishing requires
    a location and a name so the storefront isn't half-empty on the map."""
    from surface.admin import _load_meta, _save_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    if body.published and (biz.get("lat") is None or biz.get("lng") is None):
        raise HTTPException(400, "set a map location before publishing")
    if body.published:
        from surface.onboard import is_verified
        if not is_verified(meta):
            raise HTTPException(409, "verify business ownership before publishing")
    meta["published"] = bool(body.published)
    _save_meta(tid, meta)
    return {"published": meta["published"]}


@router.patch("/tenants/{tid}/business")
def patch_business(tid: str, body: BusinessPatch) -> dict[str, Any]:
    """Edit the tenant's business profile (Settings → profile editor)."""
    from surface.admin import _load_meta, _save_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    business = dict(meta.get("business") or {})
    for field in _BUSINESS_PATCH_FIELDS:
        value = getattr(body, field)
        if value is not None:
            business[field] = value
    if body.open_hours is not None:
        from workflows.activities import profile_hours
        business["hours"] = profile_hours(body.open_hours)
    meta["business"] = business
    _save_meta(tid, meta)
    # The same record a read returns. The dashboard keeps what comes back, and
    # one without `published` would have it show a live business as a draft.
    return get_business(tid)


# ─────────────────────────────────────────────────────────── photos

_PHOTO_MAX_BYTES = 5 * 1024 * 1024
_PHOTO_MAX = 12


def _photo_kind(data: bytes) -> str | None:
    """jpg, png or webp, told from the first bytes of the file itself. What
    the upload calls itself is not trusted: a page of script can be named
    photo.jpg."""
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _photos(tid: str) -> dict[str, Any]:
    from surface.admin import _load_meta
    from surface.storefront import own_photos

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    return {"photos": [{"name": p["name"], "url": p["url"]} for p in own_photos(tid, biz)], "max": _PHOTO_MAX}


@router.get("/tenants/{tid}/photos")
def list_photos(tid: str) -> dict[str, Any]:
    """The photos the owner has added to their page."""
    return _photos(tid)


@router.post("/tenants/{tid}/photos", status_code=201)
async def add_photo(tid: str, file: UploadFile) -> dict[str, Any]:
    """Add one of the owner's own photos to their page. It shows before the
    photos on the business's Google listing."""
    import hashlib
    from surface.admin import _load_meta, _save_meta
    from surface.storefront import own_photos
    from tenancy.factory import for_tenant

    meta = _load_meta(tid)
    if meta is None or not isinstance(meta.get("business"), dict):
        raise HTTPException(404, "this business has no page yet")
    data = await file.read(_PHOTO_MAX_BYTES + 1)
    if len(data) > _PHOTO_MAX_BYTES:
        raise HTTPException(413, "A photo can be up to 5 MB. Try a smaller one.")
    kind = _photo_kind(data)
    if kind is None:
        raise HTTPException(415, "That is not a photo we can show. Use a JPEG, PNG or WebP picture.")
    name = f"{hashlib.sha1(data).hexdigest()[:16]}.{kind}"
    names = [p["name"] for p in own_photos(tid, meta["business"])]
    if name not in names:
        if len(names) >= _PHOTO_MAX:
            raise HTTPException(409, f"You can have up to {_PHOTO_MAX} photos. Remove one first.")
        media = for_tenant(tid).home / "media"
        media.mkdir(parents=True, exist_ok=True)
        (media / name).write_bytes(data)
        meta["business"]["own_photos"] = [*names, name]
        _save_meta(tid, meta)
    return _photos(tid)


@router.delete("/tenants/{tid}/photos/{name}")
def remove_photo(tid: str, name: str) -> dict[str, Any]:
    """Take one of the owner's photos off their page."""
    from surface.admin import _load_meta, _save_meta
    from surface.storefront import own_photos
    from tenancy.factory import for_tenant

    meta = _load_meta(tid)
    if meta is None or not isinstance(meta.get("business"), dict):
        raise HTTPException(404, f"tenant {tid!r} not found")
    names = [p["name"] for p in own_photos(tid, meta["business"])]
    if name not in names:
        raise HTTPException(404, "photo not found")
    meta["business"]["own_photos"] = [n for n in names if n != name]
    _save_meta(tid, meta)
    (for_tenant(tid).home / "media" / name).unlink(missing_ok=True)
    return _photos(tid)


class PeoplePut(BaseModel):
    emails: list[str] = Field(max_length=10)

    @field_validator("emails")
    @classmethod
    def _addresses(cls, v: list[str]) -> list[str]:
        import re

        out: list[str] = []
        for raw in v:
            email = raw.strip().lower()
            if not re.fullmatch(r"[^@\s|]+@[^@\s|]+\.[^@\s|]+", email):
                raise ValueError(f"{raw.strip() or 'that'} is not an email address")
            if email not in out:
                out.append(email)
        return out


def _is_owner(meta: dict[str, Any], request: Request, authorization: str) -> bool:
    """Whether the caller is the business's owner, or an operator: the two who
    decide who else runs it, and who may delete it."""
    from surface.auth_deps import SESSION_COOKIE, is_admin, verify_session_cookie

    if is_admin(request, authorization):
        return True
    email = verify_session_cookie(request.cookies.get(SESSION_COOKIE, ""))
    return bool(email) and email == str(meta.get("owner_email") or "")


def _people_of(meta: dict[str, Any], request: Request, authorization: str) -> dict[str, Any]:
    staff = meta.get("staff_emails")
    return {
        "owner": str(meta.get("owner_email") or ""),
        "people": list(staff) if isinstance(staff, list) else [],
        # Whether the one asking may change the list.
        "can_change": _is_owner(meta, request, authorization),
    }


@router.get("/tenants/{tid}/people")
def get_people(tid: str, request: Request, authorization: str = Header(default="")) -> dict[str, Any]:
    """Who can sign in to run this business: its owner, and the people the
    owner has added. They sign in with the Google account of that address."""
    from surface.admin import _load_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    return _people_of(meta, request, authorization)


@router.put("/tenants/{tid}/people")
def put_people(
    tid: str, body: PeoplePut, request: Request, authorization: str = Header(default=""),
) -> dict[str, Any]:
    """Set who else runs the business. Only its owner (or an operator) may:
    someone who was added cannot add others, or take the owner's place."""
    from surface.admin import _load_meta, _save_meta

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    if not _is_owner(meta, request, authorization):
        raise HTTPException(403, "only the owner can change who runs the business")
    meta["staff_emails"] = [e for e in body.emails if e != str(meta.get("owner_email") or "")]
    _save_meta(tid, meta)
    return _people_of(meta, request, authorization)


@router.delete("/tenants/{tid}", status_code=204)
def delete_business(tid: str, request: Request, authorization: str = Header(default="")) -> None:
    """Delete a business and everything it holds: its page, bookings, chats
    and customers. For its owner or an operator. Someone the owner has added
    to help run it cannot delete it."""
    from surface.admin import _load_meta, delete_tenant

    meta = _load_meta(tid)
    if meta is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    if not _is_owner(meta, request, authorization):
        raise HTTPException(403, "only the owner can delete the business")
    delete_tenant(tid)


# ─────────────────────────────────────────────────────────── notifications


class NotificationsRead(BaseModel):
    ids: list[str]


@router.get("/tenants/{tid}/notifications")
def list_notifications(
    tid: str,
    limit: int | None = None,
    unread: bool = False,
) -> dict[str, Any]:
    from tenancy.notifications import list_notifications as feed_list, unread_count

    # A notice about a booking is read by a person. Give it who booked and for
    # when, so the dashboard has no reason to show the booking's id.
    entries = feed_list(tid, limit=limit, unread_only=unread)
    bookings = {b["booking_id"]: b for b in _all_bookings(tid)}
    for e in entries:
        b = bookings.get(str((e.get("data") or {}).get("booking_id") or ""))
        e["booking"] = b and {
            "name": b["customer_name"] or b["customer_email"] or "", "slot": b["slot"],
        }
    return {"notifications": entries, "unread_count": unread_count(tid)}


@router.post("/tenants/{tid}/notifications/read")
def mark_notifications_read(tid: str, body: NotificationsRead) -> dict[str, Any]:
    from tenancy.notifications import mark_read

    return {"updated": mark_read(tid, body.ids)}


@router.get("/tenants/{tid}/users")
def list_users(tid: str) -> dict[str, list[dict[str, Any]]]:
    from tenancy.audit import read_events

    per_user: dict[str, dict[str, Any]] = {}
    sessions_by_user: dict[str, set[str]] = {}
    for evt in read_events(tid):
        uid = str(evt.get("user_id") or "")
        if not uid:
            continue
        ts = evt.get("ts")
        if not isinstance(ts, (int, float)):
            continue
        row = per_user.setdefault(uid, {
            "user_id": uid,
            "first_seen": float(ts),
            "last_seen": float(ts),
            "sessions": 0,
            "bookings": 0,
        })
        row["first_seen"] = min(float(row["first_seen"]), float(ts))
        row["last_seen"] = max(float(row["last_seen"]), float(ts))
        sid = evt.get("session_id")
        if sid:
            sessions_by_user.setdefault(uid, set()).add(str(sid))

    for uid, sids in sessions_by_user.items():
        per_user[uid]["sessions"] = len(sids)

    for b in _all_bookings(tid):
        uid = str(b["user_id"] or "")
        if not uid:
            continue
        created = float(b["created_at"])
        row = per_user.setdefault(uid, {
            "user_id": uid,
            "first_seen": created,
            "last_seen": created,
            "sessions": 0,
            "bookings": 0,
        })
        row["bookings"] = int(row["bookings"]) + 1
        row["first_seen"] = min(float(row["first_seen"]), created)
        row["last_seen"] = max(float(row["last_seen"]), created)

    people = _people(tid)
    for uid, row in per_user.items():
        row.update(people.get(uid, {"name": "", "email": "", "phone": ""}))
    users = sorted(per_user.values(), key=lambda r: float(r["last_seen"]), reverse=True)
    return {"users": users}


@router.get("/tenants/{tid}/users/{uid}")
def get_user(tid: str, uid: str) -> dict[str, Any]:
    bookings = _all_bookings(tid, user_id=uid)
    sessions = _aggregate_sessions(tid, user_filter=uid)
    return {"user_id": uid, **_people(tid).get(uid, {"name": "", "email": "", "phone": ""}),
            "bookings": bookings, "sessions": sessions}


@router.delete("/tenants/{tid}/users/{uid}", status_code=status.HTTP_200_OK)
def delete_user_data(tid: str, uid: str) -> dict[str, Any]:
    """GDPR erasure — purge one user's bookings + audit history from this
    tenant. Idempotent. Returns how much was removed."""
    from surface.admin import _load_meta
    from workflows.bookings_store import bookings_for
    from tenancy.audit import purge_user

    if _load_meta(tid) is None:
        raise HTTPException(404, f"tenant {tid!r} not found")
    bookings_removed = bookings_for(tid).delete_by_user(uid)
    events_removed = purge_user(tid, uid)
    return {
        "user_id": uid,
        "bookings_removed": bookings_removed,
        "audit_events_removed": events_removed,
    }


# ─────────────────────────────────────────────────────────── marketplace


def _catalog_path() -> Path:
    return Path(__file__).resolve().parent.parent / "marketplace" / "catalog.json"


def _catalog() -> list[dict[str, Any]]:
    path = _catalog_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    agents = data.get("agents")
    return agents if isinstance(agents, list) else []


def _catalog_entry(slug: str) -> dict[str, Any] | None:
    for entry in _catalog():
        if entry.get("slug") == slug:
            return entry
    return None


def _config_schema(slug: str) -> dict[str, Any]:
    """The bundle's config_schema (field→{type,label,default}) from skill.toml.

    Surfaced by the marketplace endpoint so the frontend can render an install
    form. Empty dict when the bundle declares none (e.g. enquiry-generic)."""
    from microagents.loader import load_skill

    try:
        schema = load_skill(slug).manifest.get("config_schema")
    except FileNotFoundError:
        return {}
    return schema if isinstance(schema, dict) else {}


def _offered_schema(slug: str) -> dict[str, Any]:
    """An agent's settings as an owner is offered them. A deposit is left out
    while the service takes no payments: it would be set on the form and never
    collected."""
    from services import payments

    schema = _config_schema(slug)
    if payments.is_enabled():
        return schema
    return {k: f for k, f in schema.items() if not (isinstance(f, dict) and f.get("type") == "money")}


# Catalog is not per-tenant; the merchant Console's Agents tab needs it,
# so any signed-in merchant session passes alongside the admin bearer.
marketplace_router = APIRouter(
    prefix="/v1/marketplace",
    dependencies=[Depends(require_admin_or_merchant)],
    tags=["marketplace"],
)


@marketplace_router.get("/agents")
def marketplace_agents(vertical: str | None = None) -> dict[str, list[dict[str, Any]]]:
    agents = _catalog()
    if vertical:
        wanted = {v.strip() for v in vertical.split(",") if v.strip()}
        agents = [
            a for a in agents
            if (verts := {v.strip() for v in str(a.get("vertical", "")).split(",")})
            and ("any" in verts or wanted & verts)
        ]
    # Attach each bundle's config_schema so the frontend can render an install
    # form. Sourced from skill.toml, not the catalog JSON (single source).
    agents = [{**a, "config_schema": _offered_schema(str(a.get("slug") or ""))} for a in agents]
    return {"agents": agents}


# ─────────────────────────────────────────────────────────── installed agents


def _agents_dir(tid: str) -> Path:
    from tenancy.factory import for_tenant
    return for_tenant(tid).agents_dir


def _touch_reload(agents_dir: Path) -> None:
    (agents_dir / ".reload").touch()


def _parse_version(raw: str) -> tuple[int, ...] | None:
    try:
        return tuple(int(part) for part in raw.split("."))
    except ValueError:
        return None


def _installed_bundles(agents_dir: Path) -> dict[str, Path]:
    """slug → highest-semver bundle dir. Includes disabled bundles (the
    admin must see them; only the loader skips them)."""
    best: dict[str, tuple[tuple[int, ...], Path]] = {}
    if not agents_dir.is_dir():
        return {}
    for d in agents_dir.iterdir():
        if not d.is_dir() or d.name.startswith(".") or "@" not in d.name:
            continue
        slug, _, raw_ver = d.name.rpartition("@")
        version = _parse_version(raw_ver)
        if not slug or version is None:
            continue
        cur = best.get(slug)
        if cur is None or version > cur[0]:
            best[slug] = (version, d)
    return {slug: path for slug, (_, path) in best.items()}


def _usage_by_role(tid: str) -> dict[str, dict[str, Any]]:
    """role → {last_used_at, sessions} from the audit log. An installed
    bundle's slug IS the role the loader serves it under, so audit rows
    with role == slug are that agent's real usage."""
    from tenancy.audit import read_events

    out: dict[str, dict[str, Any]] = {}
    for evt in read_events(tid):
        role = str(evt.get("role") or "")
        ts = evt.get("ts")
        if not role or not isinstance(ts, (int, float)):
            continue
        row = out.setdefault(role, {"last_used_at": float(ts), "sessions": set()})
        row["last_used_at"] = max(float(row["last_used_at"]), float(ts))
        sid = evt.get("session_id")
        if sid:
            row["sessions"].add(str(sid))
    return out


def _read_config(bundle_dir: Path) -> dict[str, Any]:
    cfg_path = bundle_dir / "config.json"
    if not cfg_path.exists():
        return {}
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    return cfg if isinstance(cfg, dict) else {}


def _installed_agent_dict(
    slug: str, bundle_dir: Path, usage: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    u = usage.get(slug)
    return {
        "slug": slug,
        "version": bundle_dir.name.rpartition("@")[2],
        "enabled": not (bundle_dir / "disabled").exists(),
        "config": _read_config(bundle_dir),
        "installed_at": bundle_dir.stat().st_mtime,
        "last_used_at": float(u["last_used_at"]) if u else None,
        "conversation_count": len(u["sessions"]) if u else 0,
    }


class AgentInstall(BaseModel):
    version: str | None = None
    config: dict[str, Any] | None = None


class AgentPatch(BaseModel):
    enabled: bool | None = None
    config: dict[str, Any] | None = None


@router.get("/tenants/{tid}/agents")
def list_installed_agents(tid: str) -> dict[str, list[dict[str, Any]]]:
    agents_dir = _agents_dir(tid)
    usage = _usage_by_role(tid)
    rows = [
        _installed_agent_dict(slug, path, usage)
        for slug, path in _installed_bundles(agents_dir).items()
    ]
    rows.sort(key=lambda r: float(r["installed_at"]), reverse=True)
    return {"agents": rows}


@router.post("/tenants/{tid}/agents/{slug}", status_code=status.HTTP_201_CREATED)
def install_agent(tid: str, slug: str, body: AgentInstall | None = None) -> dict[str, Any]:
    entry = _catalog_entry(slug)
    if entry is None:
        raise HTTPException(404, f"agent {slug!r} not in catalog")
    if not entry.get("available", True):
        raise HTTPException(409, f"agent {slug!r} is not yet available")

    # v1: catalog agents are the local bundles shipped with the package —
    # no tarball fetch yet.
    from microagents import SKILLS_DIR
    src = SKILLS_DIR / slug
    if not (src / "skill.toml").exists() or not (src / "prompt.md").exists():
        raise HTTPException(409, f"agent {slug!r} has no local bundle source")

    version = (body.version if body else None) or str(entry.get("version") or "0.0.0")
    agents_dir = _agents_dir(tid)
    dest = agents_dir / f"{slug}@{version}"
    shutil.copytree(src, dest, dirs_exist_ok=True)
    # Reinstall re-enables.
    (dest / "disabled").unlink(missing_ok=True)

    config = dict(entry.get("default_config") or {})
    if body and body.config:
        config.update(body.config)
    (dest / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
    _touch_reload(agents_dir)
    return _installed_agent_dict(slug, dest, _usage_by_role(tid))


@router.patch("/tenants/{tid}/agents/{slug}")
def patch_agent(tid: str, slug: str, body: AgentPatch) -> dict[str, Any]:
    agents_dir = _agents_dir(tid)
    bundle_dir = _installed_bundles(agents_dir).get(slug)
    if bundle_dir is None:
        raise HTTPException(404, f"agent {slug!r} not installed")

    if body.enabled is not None:
        marker = bundle_dir / "disabled"
        if body.enabled:
            marker.unlink(missing_ok=True)
        else:
            marker.touch()
    if body.config is not None:
        merged = {**_read_config(bundle_dir), **body.config}
        (bundle_dir / "config.json").write_text(json.dumps(merged, indent=2), encoding="utf-8")
    _touch_reload(agents_dir)
    return _installed_agent_dict(slug, bundle_dir, _usage_by_role(tid))


@router.delete("/tenants/{tid}/agents/{slug}", status_code=status.HTTP_204_NO_CONTENT)
def uninstall_agent(tid: str, slug: str) -> None:
    agents_dir = _agents_dir(tid)
    victims = [
        d for d in agents_dir.iterdir()
        if d.is_dir() and not d.name.startswith(".") and d.name.rpartition("@")[0] == slug
    ] if agents_dir.is_dir() else []
    if not victims:
        raise HTTPException(404, f"agent {slug!r} not installed")

    trash = agents_dir / ".trash"
    trash.mkdir(exist_ok=True)
    for d in victims:
        dest = trash / d.name
        if dest.exists():
            dest = trash / f"{d.name}-{int(time.time() * 1000)}"
        shutil.move(str(d), str(dest))
    _touch_reload(agents_dir)
