"""Deposit settlement + Stripe config — the consumer-facing payment surface.

Flow: the booking saga creates a deposit PaymentIntent and returns its
`client_secret` to the browser, which confirms the card via Stripe's Payment
Element. On success the client calls `settle-deposit`; we verify the intent
really succeeded (server-side, so a client can't fake it), flip the booking to
confirmed, and fire the merchant notification the saga deferred.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/v1/payments", tags=["payments"])


@router.get("/config")
def payments_config() -> dict[str, Any]:
    """What the browser needs to init Stripe.js. `enabled` is False when no key
    is configured — the client then skips the deposit UI entirely."""
    from services import payments
    return {
        "enabled": payments.is_enabled(),
        "publishable_key": payments.publishable_key(),
        "currency": payments.default_currency(),
    }


class SettleRequest(BaseModel):
    tenant_id: str
    booking_id: str


@router.post("/settle-deposit")
def settle_deposit(body: SettleRequest) -> dict[str, Any]:
    """Verify the deposit was paid, then confirm the booking. Idempotent."""
    from surface.admin import _load_meta
    from services import payments
    from workflows.bookings_store import bookings_for
    from tenancy.notifications import append as feed_append

    if _load_meta(body.tenant_id) is None:
        raise HTTPException(404, f"tenant {body.tenant_id!r} not found")

    store = bookings_for(body.tenant_id)
    booking = store.get(body.booking_id)
    if booking is None:
        raise HTTPException(404, "booking not found")

    # Idempotent: already settled → return the confirmed state.
    if booking.payment_status == "paid" and booking.status == "confirmed":
        return {"status": "confirmed", "payment_status": "paid", "booking_id": booking.booking_id}

    if not booking.payment_intent_id:
        raise HTTPException(400, "booking has no deposit to settle")

    status = payments.intent_status(booking.payment_intent_id)
    if status != "succeeded":
        # Not paid yet (or Stripe unreachable) — client should retry after the
        # Element confirms. 402 = payment required.
        raise HTTPException(402, f"deposit not paid (intent status: {status or 'unknown'})")

    store.set_payment(body.booking_id, payment_status="paid", status="confirmed")
    feed_append(
        body.tenant_id,
        kind="booking_confirmed",
        title="Booking confirmed (deposit paid)",
        body=f"Booking {booking.booking_id} is confirmed — deposit received.",
        data={
            "booking_id": booking.booking_id,
            "slot": booking.slot,
            "party_size": booking.party_size,
            "deposit_cents": booking.deposit_cents,
        },
    )
    return {"status": "confirmed", "payment_status": "paid", "booking_id": booking.booking_id}
