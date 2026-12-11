"""ReminderWorkflow — a durable timer that fires a booking reminder.

Started when a booking confirms with a configured `reminder_minutes`. It sleeps
(durably, surviving worker restarts) until `slot − reminder_minutes`, then runs
the `send_reminder` activity, which re-checks the booking is still confirmed
before emailing. One workflow per booking, id `reminder:{tenant}:{booking_id}`,
so it's naturally idempotent and cancellable.

The slot is the wall clock time at the business. What instant that is depends
on the business's time zone, so it is worked out by the `reminder_due`
activity, not here.

Kept separate from ConversationWorkflow: reminders outlive the chat session, so
they run as independent workflows (started via the Temporal client), not as
part of the session.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from temporalio import workflow
from temporalio.common import RetryPolicy


@dataclass
class ReminderInput:
    tenant_id: str
    booking_id: str
    business_name: str
    slot: str            # ISO datetime of the booking
    reminder_minutes: int


def _seconds_until_reminder(slot: str, reminder_minutes: int, now: datetime) -> float:
    """Seconds from `now` until (slot − reminder_minutes). Negative/zero when
    the reminder time has already passed."""
    try:
        dt = datetime.fromisoformat(slot.replace("Z", ""))
    except ValueError:
        return -1.0
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    fire_at = dt - timedelta(minutes=reminder_minutes)
    return (fire_at - now).total_seconds()


@workflow.defn(name="ReminderWorkflow")
class ReminderWorkflow:
    @workflow.run
    async def run(self, inp: ReminderInput) -> dict:
        if workflow.patched("business-clock"):
            due = await workflow.execute_activity(
                "reminder_due",
                args=[{"tenant_id": inp.tenant_id, "slot": inp.slot,
                       "reminder_minutes": inp.reminder_minutes}],
                start_to_close_timeout=timedelta(seconds=10),
                retry_policy=RetryPolicy(maximum_attempts=3),
            )
            delay = float(due.get("at") or 0) - workflow.now().timestamp()
        else:
            # A timer set before businesses had a clock of their own: it read
            # the slot as UTC, and has to go on doing so to be replayed.
            delay = _seconds_until_reminder(
                inp.slot, inp.reminder_minutes, workflow.now(),
            )
        # Nothing to wait for (booking is too soon / in the past) → skip; a
        # reminder after the fact is noise.
        if delay <= 0:
            return {"fired": False, "reason": "reminder_time_passed"}

        await workflow.sleep(delay)

        result = await workflow.execute_activity(
            "send_reminder",
            args=[{
                "tenant_id": inp.tenant_id,
                "booking_id": inp.booking_id,
                "business_name": inp.business_name,
            }],
            start_to_close_timeout=timedelta(seconds=20),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        return {"fired": bool(result.get("sent")), "result": result}
