"""Customer-facing reservation management — the "Your bookings" return loop.

Reads the chat-saga `BookingsStore` (NOT the mobile `OrdersStore`) across every
tenant, so a customer can see their upcoming bookings and cancel one (refunding
any captured deposit).

Who may see or cancel a booking is decided from cookies the server issued,
never from an email or id the caller types:

- the guest cookie (`plnt_guest`, httponly): its chat user id is the one the
  booking was made under, so the browser that booked can manage the booking;
- a signed in Google session (`plnt_onboard`): its email matches the booking's
  customer email, which also works from another device.

    GET  /v1/reservations/identity      → {"user_id"}  (sets the guest cookie once)
    GET  /v1/reservations
    POST /v1/reservations/{tenant_id}/{booking_id}/cancel
    POST /v1/reservations/{tenant_id}/{booking_id}/move   {"slot"}
"""
from __future__ import annotations

import re
import secrets
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from surface.auth_deps import (
    GUEST_COOKIE, GUEST_TTL, SESSION_COOKIE, guest_user_id, secure_cookies, verify_session_cookie,
)

router = APIRouter(prefix="/v1/reservations", tags=["reservations"])

# A booking the customer can still act on.
_ACTIVE = {"confirmed", "pending_payment"}

# Earlier bookings (gone by, cancelled or missed) are listed this far back,
# and this many at most, so a customer can book the same place again.
_EARLIER_DAYS = 90
_EARLIER_MAX = 20

_GUEST_TOKEN = re.compile(r"[0-9a-f]{64}")


def _norm(s: str | None) -> str:
    return (s or "").strip().lower()


def _slot_epoch(slot: str) -> float:
    try:
        return datetime.fromisoformat(slot).timestamp()
    except (ValueError, TypeError):
        return 0.0


def _guest_token(request: Request) -> str:
    token = request.cookies.get(GUEST_COOKIE, "")
    return token if _GUEST_TOKEN.fullmatch(token) else ""


def _caller(request: Request) -> tuple[str, str]:
    """Who is asking: the chat user id behind this browser's guest cookie, and
    the email of a signed in Google session. Either may be empty."""
    token = _guest_token(request)
    user_id = guest_user_id(token) if token else ""
    email = verify_session_cookie(request.cookies.get(SESSION_COOKIE, "")) or ""
    return user_id, _norm(email)


def _owns(b, user_id: str, email: str) -> bool:
    return bool(
        (user_id and b.user_contact == user_id)
        or (email and _norm(b.customer_email) == email)
    )


@router.get("/identity")
def identity(request: Request, response: Response) -> dict[str, str]:
    """Give this browser its guest cookie (once) and the chat user id that
    goes with it. The web app opens its chat socket under this id."""
    token = _guest_token(request)
    if not token:
        token = secrets.token_hex(32)
        response.set_cookie(
            GUEST_COOKIE, token, max_age=GUEST_TTL, httponly=True, samesite="lax",
            secure=secure_cookies(),
        )
    return {"user_id": guest_user_id(token)}


@router.get("")
def my_reservations(request: Request) -> dict[str, Any]:
    """The caller's bookings across all businesses: those coming up, soonest
    first, then earlier ones (gone by, cancelled or missed), latest first.
    `upcoming` says which is which, by each business's own clock."""
    from datetime import timedelta

    from surface.admin import _list_tenant_ids, _load_meta
    from surface.admin_v2 import _service_of
    from tenancy import clock
    from workflows.bookings_store import bookings_for

    user_id, email = _caller(request)
    if not user_id and not email:
        return {"reservations": []}

    ahead: list[dict[str, Any]] = []
    behind: list[dict[str, Any]] = []
    for tid in _list_tenant_ids():
        meta = _load_meta(tid)
        if meta is None:
            continue
        biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
        biz_name = str(biz.get("name") or meta.get("display_name") or tid)
        now = clock.now(tid)
        since = (now - timedelta(days=_EARLIER_DAYS)).isoformat(timespec="seconds")
        rows, _ = bookings_for(tid).list_all()
        for b in rows:
            if not _owns(b, user_id, email):
                continue
            upcoming = b.status in _ACTIVE and b.slot >= now.isoformat(timespec="seconds")
            # An unpaid hold that has gone by was never a booking.
            if not upcoming and (b.status == "pending_payment" or b.slot < since):
                continue
            (ahead if upcoming else behind).append({
                "tenant_id": tid,
                "booking_id": b.booking_id,
                "business_name": b.business_name or biz_name,
                "slot": b.slot,
                "party_size": b.party_size,
                "status": b.status,
                "upcoming": upcoming,
                "service": _service_of(b.notes),
                "address": str(biz.get("address") or ""),
                "lat": biz.get("lat"),
                "lng": biz.get("lng"),
                "place_id": str(biz.get("place_id") or ""),
                # A sample made of a real place carries that place's id, and
                # its bookings never reach it.
                "sample": bool(meta.get("sample")),
                "deposit_cents": b.deposit_cents,
                "payment_status": b.payment_status,
                "currency": b.currency,
            })
    ahead.sort(key=lambda r: _slot_epoch(r["slot"]))
    behind.sort(key=lambda r: _slot_epoch(r["slot"]), reverse=True)
    return {"reservations": ahead + behind[:_EARLIER_MAX]}


def cancel_booking(tenant_id: str, b, *, by: str) -> dict[str, Any]:
    """Cancel a booking and return its deposit. `by` is "guest" or "business":
    whoever did not do it is the one who is told (the business by a notice on
    its dashboard, the customer by email)."""
    from services import email, payments
    from tenancy.notifications import append as feed_append
    from workflows.activities import _fmt_slot
    from workflows.bookings_store import bookings_for

    store = bookings_for(tenant_id)
    if store.cancel(b.booking_id, f"cancelled by {by}") == "not_found":
        raise HTTPException(404, "booking not found")

    # Refund a captured deposit; leaves it at cancelled + payment_status refunded.
    refunded = False
    if b.payment_status == "paid" and b.payment_intent_id:
        r = payments.refund(b.payment_intent_id, reason=f"{by} cancelled")
        if r is not None:
            store.set_payment(b.booking_id, payment_status="refunded", status="cancelled")
            refunded = True

    if by == "guest":
        feed_append(
            tenant_id,
            kind="booking_cancelled",
            title="Booking cancelled by guest",
            body=(f"Booking {b.booking_id} was cancelled by the customer."
                  + (" Their deposit was returned." if refunded else "")),
            data={"booking_id": b.booking_id, "refunded": refunded},
        )
        from microagents.tools.notify import tell_business
        tell_business(tenant_id, b.booking_id, "cancelled their booking")
    elif b.customer_email:
        name = b.business_name or _business_name(tenant_id)
        email.send_email(
            to=b.customer_email,
            subject=f"Your booking at {name} was cancelled",
            body=(f"{name} has cancelled your booking for {_fmt_slot(b.slot)}."
                  + (" Your deposit is on its way back to you." if refunded else "")
                  + "\n\nYou can book another time from their page."),
        )
    return {"status": "cancelled", "refunded": refunded}


def _business_name(tenant_id: str) -> str:
    from surface.admin import _load_meta

    meta = _load_meta(tenant_id) or {}
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    return str(biz.get("name") or meta.get("display_name") or tenant_id)


@router.post("/{tenant_id}/{booking_id}/cancel")
def cancel_reservation(
    tenant_id: str, booking_id: str, request: Request,
) -> dict[str, Any]:
    """Cancel a booking the caller owns, refunding a captured deposit."""
    from surface.admin import _load_meta
    from workflows.bookings_store import bookings_for

    if _load_meta(tenant_id) is None:
        raise HTTPException(404, f"tenant {tenant_id!r} not found")
    b = bookings_for(tenant_id).get(booking_id)
    if b is None:
        raise HTTPException(404, "booking not found")

    user_id, email = _caller(request)
    if not _owns(b, user_id, email):
        raise HTTPException(403, "this booking was made from another browser or account")
    return cancel_booking(tenant_id, b, by="guest")


class MoveRequest(BaseModel):
    slot: str


@router.post("/{tenant_id}/{booking_id}/move")
async def move_reservation(
    tenant_id: str, booking_id: str, body: MoveRequest, request: Request,
) -> dict[str, Any]:
    """Move a booking the caller owns to another free time. The business sees
    it in its feed; the reminder follows the new time."""
    from surface.admin import _load_meta
    from surface.admin_v2 import _SLOT_RE, move_to
    from tenancy.notifications import append as feed_append
    from workflows.activities import _fmt_slot
    from workflows.bookings_store import bookings_for

    if _load_meta(tenant_id) is None:
        raise HTTPException(404, f"tenant {tenant_id!r} not found")
    if not re.fullmatch(_SLOT_RE, body.slot):
        raise HTTPException(422, "slot must be a time like 2026-01-05T17:30:00")
    b = bookings_for(tenant_id).get(booking_id)
    if b is None:
        raise HTTPException(404, "booking not found")
    user_id, email = _caller(request)
    if not _owns(b, user_id, email):
        raise HTTPException(403, "this booking was made from another browser or account")
    await move_to(tenant_id, b, body.slot, owner=False)
    if body.slot != b.slot:
        who = b.customer_name or "A customer"
        feed_append(
            tenant_id, kind="booking_moved",
            title=f"{who} moved their booking to {_fmt_slot(body.slot)}",
            body=f"It was {_fmt_slot(b.slot)}.",
            data={"booking_id": booking_id, "slot": body.slot},
            key=f"{booking_id}@{body.slot}",
        )
    return {"status": "moved", "slot": body.slot}


@router.get("/replies/{tenant_id}")
def my_replies(tenant_id: str, request: Request) -> dict[str, Any]:
    """What a business wrote back to this person in its chat: answers to what
    its helper could not answer, and anything else the owner said. Only the
    caller's own."""
    from tenancy.asks import replies_to

    user_id, _ = _caller(request)
    return {"replies": [
        {"id": e["id"], "ts": e["ts"], "text": e["text"]} for e in replies_to(tenant_id, user_id)
    ]}
