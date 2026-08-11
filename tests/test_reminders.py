"""Feature C — reminders + confirmations.

Covers the durable ReminderWorkflow timer (via Temporal time-skipping), the
delay math, and the best-effort confirmation/reminder activities.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pytest


# ─────────────────────────────────────────────── delay math (pure)


def test_seconds_until_reminder_future():
    from workflows.reminder import _seconds_until_reminder
    now = datetime(2026, 8, 14, 18, 0, tzinfo=timezone.utc)
    # slot 20:00, reminder 30m → fire at 19:30 → 90 min = 5400s away.
    assert _seconds_until_reminder("2026-08-14T20:00:00", 30, now) == 5400.0


def test_seconds_until_reminder_passed():
    from workflows.reminder import _seconds_until_reminder
    now = datetime(2026, 8, 14, 19, 45, tzinfo=timezone.utc)
    # fire time (19:30) already passed → negative.
    assert _seconds_until_reminder("2026-08-14T20:00:00", 30, now) < 0


# ─────────────────────────────────────────────── durable timer


@pytest.mark.asyncio
async def test_reminder_workflow_fires_send_reminder(monkeypatch):
    """The workflow sleeps until slot−reminder, then runs send_reminder."""
    import uuid
    from temporalio import activity
    from temporalio.worker import Worker
    from temporalio.testing import WorkflowEnvironment
    from temporalio.client import Client
    from workflows.reminder import ReminderWorkflow, ReminderInput

    called: list[dict] = []

    @activity.defn(name="send_reminder")
    async def rec_send_reminder(req: dict) -> dict:
        called.append(req)
        return {"sent": True}

    async with await WorkflowEnvironment.start_time_skipping() as env:
        client: Client = env.client
        async with Worker(
            client, task_queue="rem-test",
            workflows=[ReminderWorkflow], activities=[rec_send_reminder],
        ):
            # Slot far in the future so there's a real sleep to skip.
            start = await client.start_workflow(
                ReminderWorkflow.run,
                ReminderInput(tenant_id="t1", booking_id="bk1",
                              business_name="Bistro", slot="2027-01-01T20:00:00",
                              reminder_minutes=30),
                id=f"rem-{uuid.uuid4().hex[:8]}", task_queue="rem-test",
            )
            result = await start.result()

    assert result["fired"] is True
    assert called and called[0]["booking_id"] == "bk1"


@pytest.mark.asyncio
async def test_reminder_workflow_skips_when_past(monkeypatch):
    import uuid
    from temporalio import activity
    from temporalio.worker import Worker
    from temporalio.testing import WorkflowEnvironment
    from temporalio.client import Client
    from workflows.reminder import ReminderWorkflow, ReminderInput

    @activity.defn(name="send_reminder")
    async def never(req: dict) -> dict:  # pragma: no cover - must not run
        raise AssertionError("send_reminder should not fire for a past slot")

    async with await WorkflowEnvironment.start_time_skipping() as env:
        client: Client = env.client
        async with Worker(
            client, task_queue="rem-test2",
            workflows=[ReminderWorkflow], activities=[never],
        ):
            start = await client.start_workflow(
                ReminderWorkflow.run,
                ReminderInput(tenant_id="t1", booking_id="bk1",
                              business_name="Bistro", slot="2020-01-01T20:00:00",
                              reminder_minutes=30),
                id=f"rem-{uuid.uuid4().hex[:8]}", task_queue="rem-test2",
            )
            result = await start.result()
    assert result["fired"] is False


# ─────────────────────────────────────────────── confirmation / reminder activities


@pytest.mark.asyncio
async def test_send_confirmation_gated_on_flag(monkeypatch):
    from workflows.activities import send_confirmation
    from services import email

    sent: list[dict] = []
    monkeypatch.setattr(email, "send_email", lambda **kw: sent.append(kw) or True)

    off = await send_confirmation({"confirm_customer": False, "customer_email": "a@b.com"})
    assert off["sent"] is False and not sent

    on = await send_confirmation({
        "confirm_customer": True, "customer_email": "a@b.com",
        "business_name": "Bistro", "slot": "2026-08-14T20:00:00", "booking_id": "bk1",
    })
    assert on["sent"] is True and sent[0]["to"] == "a@b.com"


@pytest.mark.asyncio
async def test_send_reminder_skips_cancelled(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    from workflows import bookings_store as bs
    bs.clear_cache()
    from workflows.activities import send_reminder

    store = bs.bookings_for("t1")
    store.upsert_confirmed(idempotency_key="k", booking_id="bk1", business_id="x",
                           slot="2026-08-14T20:00:00", user_contact="u",
                           customer_email="a@b.com")
    store.cancel("bk1", "changed plans")

    out = await send_reminder({"tenant_id": "t1", "booking_id": "bk1", "business_name": "X"})
    assert out["sent"] is False and out["reason"] == "not_confirmed"
    bs.clear_cache()
