"""Customer-facing reservation management — the "Your bookings" return loop.

Reads the chat-saga `BookingsStore` (NOT the mobile `OrdersStore`) across every
tenant, keyed off the email a customer gave at booking time, so a customer can
see their upcoming bookings and cancel one (refunding any captured deposit).

    GET  /v1/reservations?email=<email>
    POST /v1/reservations/{tenant_id}/{booking_id}/cancel   {email}
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

router = APIRouter(prefix="/v1/reservations", tags=["reservations"])

# A booking the customer can still see/act on. Cancelled/failed drop off.
_ACTIVE = {"confirmed", "pending_payment"}


def _norm(s: str | None) -> str:
    return (s or "").strip().lower()


def _slot_epoch(slot: str) -> float:
    try:
        return datetime.fromisoformat(slot).timestamp()
    except (ValueError, TypeError):
        return 0.0


@router.get("")
def my_reservations(email: str = Query(default="")) -> dict[str, Any]:
    """A customer's active bookings across all businesses, soonest first."""
    from surface.admin import _list_tenant_ids, _load_meta
    from workflows.bookings_store import bookings_for

    e = _norm(email)
    if "@" not in e:
        raise HTTPException(422, "a valid email is required")

    out: list[dict[str, Any]] = []
    for tid in _list_tenant_ids():
        meta = _load_meta(tid)
        if meta is None:
            continue
        biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
        biz_name = str(biz.get("name") or meta.get("display_name") or tid)
        rows, _ = bookings_for(tid).list_all()
        for b in rows:
            if b.status not in _ACTIVE:
                continue
            # The email may be the explicit customer_email OR the user_contact
            # (the chat path fills user_contact with the email when given).
            if _norm(b.customer_email) != e and _norm(b.user_contact) != e:
                continue
            out.append({
                "tenant_id": tid,
                "booking_id": b.booking_id,
                "business_name": b.business_name or biz_name,
                "slot": b.slot,
                "party_size": b.party_size,
                "status": b.status,
                "deposit_cents": b.deposit_cents,
                "payment_status": b.payment_status,
                "currency": b.currency,
            })
    out.sort(key=lambda r: _slot_epoch(r["slot"]))
    return {"reservations": out}


class CancelRequest(BaseModel):
    email: str


@router.post("/{tenant_id}/{booking_id}/cancel")
def cancel_reservation(
    tenant_id: str, booking_id: str, body: CancelRequest,
) -> dict[str, Any]:
    """Cancel a booking the customer owns, refunding a captured deposit."""
    from surface.admin import _load_meta
    from workflows.bookings_store import bookings_for
    from services import payments
    from tenancy.notifications import append as feed_append

    if _load_meta(tenant_id) is None:
        raise HTTPException(404, f"tenant {tenant_id!r} not found")
    store = bookings_for(tenant_id)
    b = store.get(booking_id)
    if b is None:
        raise HTTPException(404, "booking not found")

    e = _norm(body.email)
    if _norm(b.customer_email) != e and _norm(b.user_contact) != e:
        raise HTTPException(403, "this booking isn't under that email")

    result = store.cancel(booking_id, "cancelled by guest via web")
    if result == "not_found":
        raise HTTPException(404, "booking not found")

    # Refund a captured deposit; leaves it at cancelled + payment_status refunded.
    refunded = False
    if b.payment_status == "paid" and b.payment_intent_id:
        r = payments.refund(b.payment_intent_id, reason="customer cancelled")
        if r is not None:
            store.set_payment(booking_id, payment_status="refunded", status="cancelled")
            refunded = True

    feed_append(
        tenant_id,
        kind="booking_cancelled",
        title="Booking cancelled by guest",
        body=(f"Booking {booking_id} was cancelled by the customer"
              + (" — deposit refunded" if refunded else "") + "."),
        data={"booking_id": booking_id, "refunded": refunded},
    )
    return {"status": "cancelled", "refunded": refunded}
