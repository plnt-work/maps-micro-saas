"""bookings_upsert / bookings_cancel — BookingsStore behind real tool calls.

Replaces the `_ground_create_booking` / `_ground_cancel_booking` post-hoc
overlays. The model decides when to call these; the deterministic SHA1
booking_id derivation and per-tenant idempotency guarantees stay in
BookingsStore, just no longer retrofitted onto invented model output.
"""
from __future__ import annotations

from typing import Any

from tenancy.context import TenantContext

from microagents.tools import Tool, register

# NOTE: `workflows.bookings_store` and `workflows.saga_booking` are imported
# lazily inside the tool bodies. Importing them at module top creates a
# cycle: `workflows/__init__.py` re-exports `workflows.activities`, which
# imports `microagents.agent_loop`, which imports this module via the
# tool registry's side-effect import.


_UPSERT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "idempotency_key": {
            "type": "string",
            "description": (
                "Caller-supplied key — same key returns the same booking_id "
                "across retries. The orchestrator supplies it; pass through."
            ),
        },
        "business_id": {"type": "string", "description": "Business identifier (Place ID or internal id)."},
        "slot": {"type": "string", "description": "ISO 8601 slot datetime, e.g. 2026-06-22T19:00:00."},
        "user_contact": {"type": "string", "description": "Phone or email to attach to the booking."},
        "party_size": {"type": "integer", "description": "Number of people; 0 when unknown. Pass through from inputs."},
        "customer_name": {"type": "string", "description": "Customer name when known. Pass through from inputs."},
        "customer_email": {"type": "string", "description": "Customer email when known. Pass through from inputs."},
        "customer_phone": {"type": "string", "description": "Customer phone number when known. Pass through from inputs."},
        "vertical": {"type": "string", "description": "Booking vertical (restaurant/salon/clinic). Pass through from inputs."},
        "notes": {"type": "string", "description": "What the customer told the business with the booking. Pass through from inputs."},
    },
    "required": ["idempotency_key", "business_id", "slot"],
}


def _bookings_upsert(
    ctx: TenantContext,
    *,
    idempotency_key: str,
    business_id: str,
    slot: str,
    user_contact: str = "",
    party_size: int = 0,
    customer_name: str = "",
    customer_email: str = "",
    customer_phone: str = "",
    vertical: str = "",
    notes: str = "",
) -> dict[str, Any]:
    """Tool body. Returns {booking_id, status, was_new}.

    booking_id is `bk_<sha1(idempotency_key)[:12]>` — deterministic, so a
    retry hits the same row in the per-tenant BookingsStore.

    A slot that already holds as many bookings as it can take is refused:
    {"booking_id": "", "status": "slot_full"} and nothing is written.
    """
    from workflows.activities import slot_capacity
    from workflows.bookings_store import SlotFull, bookings_for
    from workflows.saga_booking import deterministic_booking_id

    booking_id = deterministic_booking_id(idempotency_key)
    store = bookings_for(ctx.tenant_id)
    try:
        bid, was_new = store.upsert_confirmed(
            idempotency_key=idempotency_key,
            booking_id=booking_id,
            business_id=business_id,
            slot=slot,
            user_contact=user_contact,
            party_size=(int(party_size) or None) if party_size else None,
            customer_name=customer_name or None,
            customer_email=customer_email or None,
            customer_phone=customer_phone or None,
            vertical=vertical or None,
            notes=notes or None,
            capacity=slot_capacity(ctx.tenant_id, slot),
        )
    except SlotFull:
        return {"booking_id": "", "status": "slot_full", "was_new": False}
    return {
        "booking_id": bid,
        "status": "confirmed",
        "was_new": was_new,
    }


_CANCEL_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "booking_id": {"type": "string", "description": "Booking id returned by create_booking."},
        "reason": {"type": "string", "description": "Free-text cancellation reason."},
    },
    "required": ["booking_id"],
}


def _bookings_cancel(
    ctx: TenantContext, *, booking_id: str, reason: str = "",
) -> dict[str, Any]:
    """Tool body. Returns {booking_id, status} where status is one of
    'cancelled' | 'already_cancelled' | 'not_found'. Idempotent.

    If the booking had a paid deposit, it's refunded here (no-show protection
    releases the hold on a legitimate cancellation / saga compensation).
    """
    from workflows.bookings_store import bookings_for

    store = bookings_for(ctx.tenant_id)
    booking = store.get(booking_id)
    status = store.cancel(booking_id, reason)
    refund_status = None
    if status == "cancelled" and booking and booking.payment_status == "paid" \
            and booking.payment_intent_id:
        from services import payments
        result = payments.refund(booking.payment_intent_id, reason=reason)
        if result is not None:
            store.set_payment(booking_id, payment_status="refunded")
            refund_status = result.get("status")
    return {"booking_id": booking_id, "status": status, "refund": refund_status}


register(Tool(
    name="bookings_upsert",
    description=(
        "Persist a confirmed booking to the per-tenant store. The idempotency_key "
        "guarantees retries are no-ops. Returns the canonical booking_id (deterministic "
        "from the key). Always call this rather than inventing a booking_id."
    ),
    schema=_UPSERT_SCHEMA,
    fn=_bookings_upsert,
))

register(Tool(
    name="bookings_cancel",
    description=(
        "Cancel a previously created booking. Safe to call repeatedly — returns "
        "status='already_cancelled' the second time, 'not_found' for unknown ids."
    ),
    schema=_CANCEL_SCHEMA,
    fn=_bookings_cancel,
))
