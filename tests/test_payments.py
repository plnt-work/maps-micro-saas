"""Stripe deposits — collect_deposit activity, settle endpoint, refund-on-cancel.

Stripe itself is monkeypatched (no network); we verify the wiring: a configured
deposit creates an intent and holds the booking pending_payment; settle confirms
only when the intent actually succeeded; cancelling a paid booking refunds it.
"""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    for m in (tf, bs):
        m.clear_cache()
    yield tmp_path
    for m in (tf, bs):
        m.clear_cache()


def _provision(tid: str):
    from surface.admin import provision_tenant_record
    provision_tenant_record(tid, display_name=tid, extra={"business": {"name": tid}})


def _client() -> TestClient:
    from surface.payments import router
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


# ─────────────────────────────────────────────── collect_deposit activity


@pytest.mark.asyncio
async def test_collect_deposit_disabled_confirms_booking(home, monkeypatch):
    from services import payments
    from workflows.activities import collect_deposit
    from workflows.bookings_store import bookings_for

    monkeypatch.setattr(payments, "create_deposit_intent", lambda **_: None)  # Stripe off
    store = bookings_for("t1")
    store.upsert_confirmed(
        idempotency_key="k", booking_id="bk1", business_id="b", slot="s",
        user_contact="u", status="pending_payment", deposit_cents=20000,
    )
    out = await collect_deposit({"tenant_id": "t1", "booking_id": "bk1",
                                 "amount_cents": 20000, "currency": "inr"})
    assert out == {}  # no deposit collected
    b = store.get("bk1")
    assert b.status == "confirmed" and b.payment_status == "none"


@pytest.mark.asyncio
async def test_collect_deposit_enabled_attaches_intent(home, monkeypatch):
    from services import payments
    from workflows.activities import collect_deposit
    from workflows.bookings_store import bookings_for

    monkeypatch.setattr(payments, "create_deposit_intent",
                        lambda **_: {"id": "pi_1", "client_secret": "cs_1", "status": "requires_payment_method"})
    monkeypatch.setattr(payments, "publishable_key", lambda: "pk_test_x")
    store = bookings_for("t1")
    store.upsert_confirmed(
        idempotency_key="k", booking_id="bk2", business_id="b", slot="s",
        user_contact="u", status="pending_payment", deposit_cents=20000,
    )
    out = await collect_deposit({"tenant_id": "t1", "booking_id": "bk2",
                                 "amount_cents": 20000, "currency": "inr"})
    assert out["client_secret"] == "cs_1"
    assert out["publishable_key"] == "pk_test_x"
    b = store.get("bk2")
    assert b.status == "pending_payment" and b.payment_status == "requires_payment"
    assert b.payment_intent_id == "pi_1" and b.deposit_cents == 20000


# ─────────────────────────────────────────────── settle endpoint


def test_settle_requires_paid_intent(home, monkeypatch):
    from services import payments
    from workflows.bookings_store import bookings_for

    _provision("t1")
    bookings_for("t1").upsert_confirmed(
        idempotency_key="k", booking_id="bk3", business_id="b", slot="s",
        user_contact="u", status="pending_payment", deposit_cents=20000,
        payment_intent_id="pi_3", payment_status="requires_payment",
    )
    c = _client()

    # Intent not yet succeeded → 402, booking stays pending.
    monkeypatch.setattr(payments, "intent_status", lambda pid: "requires_payment_method")
    r = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "bk3"})
    assert r.status_code == 402
    assert bookings_for("t1").get("bk3").status == "pending_payment"

    # Intent succeeded → confirmed + idempotent on repeat.
    monkeypatch.setattr(payments, "intent_status", lambda pid: "succeeded")
    r = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "bk3"})
    assert r.status_code == 200 and r.json()["status"] == "confirmed"
    b = bookings_for("t1").get("bk3")
    assert b.status == "confirmed" and b.payment_status == "paid"
    r2 = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "bk3"})
    assert r2.status_code == 200 and r2.json()["payment_status"] == "paid"


def test_settle_stripe_outage_is_retryable_and_alerts_merchant(home, monkeypatch):
    """A Stripe outage must not read as 'not paid': the client gets a retryable
    503, the booking is left intact, and the merchant feed shows the failure."""
    from services import payments
    from services.payments import PaymentUnavailable
    from workflows.bookings_store import bookings_for
    from tenancy.notifications import list_notifications

    _provision("t1")
    bookings_for("t1").upsert_confirmed(
        idempotency_key="k", booking_id="bk5", business_id="b", slot="s",
        user_contact="u", status="pending_payment", deposit_cents=20000,
        payment_intent_id="pi_5", payment_status="requires_payment",
    )
    c = _client()

    def _boom(pid):
        raise PaymentUnavailable("stripe returned 503")
    monkeypatch.setattr(payments, "intent_status", _boom)

    r = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "bk5"})
    assert r.status_code == 503
    # Booking untouched so a later retry can still settle it.
    assert bookings_for("t1").get("bk5").status == "pending_payment"
    # Merchant was alerted.
    kinds = [n["kind"] for n in list_notifications("t1")]
    assert "payment_failed" in kinds


def test_settle_confirms_customer_and_schedules_reminder(home, monkeypatch):
    """The identity→confirmation→reminder wiring: a settled deposit with a
    captured customer email + policy sends the confirmation email and schedules
    the reminder. Previously uncovered end-to-end."""
    from services import payments, email
    from surface import payments as payments_surface
    from workflows.bookings_store import bookings_for

    _provision("t1")
    store = bookings_for("t1")
    store.upsert_confirmed(
        idempotency_key="k", booking_id="bk6", business_id="b", slot="2026-09-01T19:30:00",
        user_contact="u", status="pending_payment", deposit_cents=20000,
        payment_intent_id="pi_6", payment_status="requires_payment",
        customer_email="diner@example.com",
    )
    store.set_reminder_policy("bk6", reminder_minutes=30, confirm_customer=True,
                              business_name="Leopold Cafe")

    emails: list[dict] = []
    monkeypatch.setattr(email, "send_email",
                        lambda **kw: emails.append(kw) or True)
    reminders: list[tuple] = []
    async def _sched(tenant_id, booking, business_name):
        reminders.append((tenant_id, booking.booking_id, business_name))
    monkeypatch.setattr(payments_surface, "_schedule_reminder", _sched)
    monkeypatch.setattr(payments, "intent_status", lambda pid: "succeeded")

    c = _client()
    r = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "bk6"})
    assert r.status_code == 200 and r.json()["status"] == "confirmed"

    assert len(emails) == 1
    assert emails[0]["to"] == "diner@example.com"
    assert "Leopold Cafe" in emails[0]["subject"]
    assert reminders == [("t1", "bk6", "Leopold Cafe")]


def test_settle_unknown_booking_404(home):
    _provision("t1")
    c = _client()
    r = c.post("/v1/payments/settle-deposit", json={"tenant_id": "t1", "booking_id": "nope"})
    assert r.status_code == 404


# ─────────────────────────────────────────────── refund on cancel


def test_cancel_refunds_paid_deposit(home, monkeypatch):
    from services import payments
    from workflows.bookings_store import bookings_for
    from microagents.tools.bookings import _bookings_cancel
    from tenancy.context import TenantContext

    store = bookings_for("t1")
    store.upsert_confirmed(
        idempotency_key="k", booking_id="bk4", business_id="b", slot="s",
        user_contact="u", status="confirmed", deposit_cents=20000,
        payment_intent_id="pi_4", payment_status="paid",
    )
    refunded = {}
    def _refund(pid, reason=""):
        refunded["pid"] = pid
        return {"id": "re_1", "status": "succeeded"}
    monkeypatch.setattr(payments, "refund", _refund)

    out = _bookings_cancel(TenantContext("t1", "u", "sess"), booking_id="bk4", reason="changed plans")
    assert out["status"] == "cancelled"
    assert refunded["pid"] == "pi_4"
    assert store.get("bk4").payment_status == "refunded"
