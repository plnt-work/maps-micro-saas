"""Customer 'Your bookings' loop — cross-tenant list by email + cancel/refund."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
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
    from surface.reservations import router
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def _seed(tid: str, bid: str, email: str, **kw):
    from workflows.bookings_store import bookings_for
    store = bookings_for(tid)
    store.upsert_confirmed(
        idempotency_key=bid, booking_id=bid, business_id="b",
        slot="2099-01-01T20:00:00", user_contact="web-x", status="confirmed",
        party_size=2, customer_email=email, **kw,
    )
    return store


def test_list_and_cancel_with_refund(home, monkeypatch):
    from services import payments
    from workflows.bookings_store import bookings_for

    _provision("t1")
    store = _seed("t1", "bk1", "asha@example.com",
                  deposit_cents=20000, currency="inr",
                  payment_intent_id="pi_1", payment_status="paid")
    store.set_reminder_policy("bk1", reminder_minutes=30, confirm_customer=True,
                              business_name="Leopold Cafe")
    c = _client()

    res = c.get("/v1/reservations", params={"email": "asha@example.com"}).json()["reservations"]
    assert len(res) == 1
    assert res[0]["booking_id"] == "bk1" and res[0]["business_name"] == "Leopold Cafe"
    assert res[0]["deposit_cents"] == 20000

    # A different email sees nothing.
    assert c.get("/v1/reservations", params={"email": "x@example.com"}).json()["reservations"] == []

    monkeypatch.setattr(payments, "refund", lambda pid, reason="": {"id": "re_1", "status": "succeeded"})
    r = c.post("/v1/reservations/t1/bk1/cancel", json={"email": "asha@example.com"})
    assert r.status_code == 200 and r.json()["refunded"] is True
    b = bookings_for("t1").get("bk1")
    assert b.status == "cancelled" and b.payment_status == "refunded"

    # Cancelled → drops off the active list.
    assert c.get("/v1/reservations", params={"email": "asha@example.com"}).json()["reservations"] == []


def test_cancel_requires_matching_email(home):
    _provision("t1")
    _seed("t1", "bk2", "me@example.com")
    c = _client()
    r = c.post("/v1/reservations/t1/bk2/cancel", json={"email": "intruder@example.com"})
    assert r.status_code == 403


def test_list_requires_valid_email(home):
    c = _client()
    assert c.get("/v1/reservations", params={"email": "notanemail"}).status_code == 422
