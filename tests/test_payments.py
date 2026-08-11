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
