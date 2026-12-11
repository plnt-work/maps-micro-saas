"""Deposit settlement + Stripe config — the consumer-facing payment surface.

Flow: the booking saga creates a deposit PaymentIntent and returns its
`client_secret` to the browser, which confirms the card via Stripe's Payment
Element. On success the client calls `settle-deposit`; we verify the intent
really succeeded (server-side, so a client can't fake it), flip the booking to
confirmed, and fire the merchant notification the saga deferred.
"""
from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

log = logging.getLogger("plnt_cloud.payments_surface")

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
async def settle_deposit(body: SettleRequest) -> dict[str, Any]:
    """Verify the deposit was paid, then confirm the booking. Idempotent."""
    from surface.admin import _load_meta
    from services import payments, email
    from services.payments import PaymentUnavailable
    from workflows.activities import _cannot_come, _fmt_slot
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

    try:
        status = payments.intent_status(booking.payment_intent_id)
    except PaymentUnavailable as exc:
        # Stripe outage — NOT a decline. Alert the merchant so a stuck deposit
        # is visible, and tell the client to retry (503 is retryable). We leave
        # the booking untouched so a later settle can still succeed.
        log.warning("settle-deposit: stripe unavailable for %s: %s", body.booking_id, exc)
        feed_append(
            body.tenant_id,
            kind="payment_failed",
            title="Deposit could not be verified",
            body=(f"Payment processor was unreachable while confirming booking "
                  f"{booking.booking_id}. The customer was asked to retry."),
            data={"booking_id": booking.booking_id, "reason": "stripe_unavailable"},
        )
        raise HTTPException(503, "payment processor unavailable — please retry in a moment") from exc
    if status != "succeeded":
        # Cleanly not paid yet — client should retry after the Element confirms.
        # 402 = payment required.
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

    # Post-confirm: customer confirmation email + durable reminder timer, using
    # the policy stored on the booking at deposit time. Best-effort.
    biz_name = booking.business_name or body.tenant_id
    if booking.confirm_customer and booking.customer_email:
        email.send_email(
            to=booking.customer_email,
            subject=f"Your booking at {biz_name} is confirmed",
            body=(f"You are booked at {biz_name} for {_fmt_slot(booking.slot)}. Your deposit is received.\n\n"
                  f"{_cannot_come(body.tenant_id)}\n\n"
                  f"Your booking number is {booking.booking_id}."),
        )
    if booking.reminder_minutes and booking.reminder_minutes > 0:
        await _schedule_reminder(body.tenant_id, booking, biz_name)

    return {"status": "confirmed", "payment_status": "paid", "booking_id": booking.booking_id}


async def _schedule_reminder(tenant_id: str, booking, business_name: str) -> None:
    """Start the durable ReminderWorkflow for a settled deposit booking."""
    await schedule_reminder(
        tenant_id, booking.booking_id, booking.slot, int(booking.reminder_minutes), business_name,
    )


async def schedule_reminder(
    tenant_id: str, booking_id: str, slot: str, reminder_minutes: int, business_name: str,
) -> None:
    """Start the reminder timer for a booking. A timer already running for it
    (the booking has been moved to another time) is replaced, so the customer
    is reminded once, for the time the booking now has."""
    from temporalio.common import WorkflowIDConflictPolicy, WorkflowIDReusePolicy
    from channels.web_ws import get_client, TASK_QUEUE
    from workflows.reminder import ReminderWorkflow, ReminderInput

    try:
        client = await get_client()
        await client.start_workflow(
            ReminderWorkflow.run,
            ReminderInput(
                tenant_id=tenant_id, booking_id=booking_id,
                business_name=business_name, slot=slot,
                reminder_minutes=int(reminder_minutes),
            ),
            id=f"reminder:{tenant_id}:{booking_id}",
            task_queue=TASK_QUEUE,
            id_reuse_policy=WorkflowIDReusePolicy.ALLOW_DUPLICATE,
            id_conflict_policy=WorkflowIDConflictPolicy.TERMINATE_EXISTING,
        )
    except Exception as exc:  # noqa: BLE001 — non-critical, but never silent
        log.warning("reminder scheduling failed for %s/%s: %s", tenant_id, booking_id, exc)
