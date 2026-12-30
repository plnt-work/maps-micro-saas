"""Customer 'Your bookings' loop — cross-tenant list + cancel/refund, and who
is allowed to see or cancel a booking."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

EMAIL = "asha@example.com"


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "test-secret")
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


def _browser() -> tuple[TestClient, str]:
    """A fresh browser: its own cookie jar, and the chat user id the server
    gave it."""
    from surface.reservations import router
    app = FastAPI()
    app.include_router(router)
    c = TestClient(app)
    return c, c.get("/v1/reservations/identity").json()["user_id"]


def _seed(tid: str, bid: str, user_id: str, email: str = EMAIL, **kw):
    """A booking as the chat saga writes it: `user_contact` is the chat user id."""
    from workflows.bookings_store import bookings_for
    store = bookings_for(tid)
    store.upsert_confirmed(
        idempotency_key=bid, booking_id=bid, business_id="b",
        slot="2099-01-01T20:00:00", user_contact=user_id, status="confirmed",
        party_size=2, customer_email=email, **kw,
    )
    return store


def _listed(c: TestClient, **kw) -> list[str]:
    return [r["booking_id"] for r in c.get("/v1/reservations", **kw).json()["reservations"]]


def test_list_and_cancel_with_refund(home, monkeypatch):
    from services import payments
    from workflows.bookings_store import bookings_for

    _provision("t1")
    c, me = _browser()
    store = _seed("t1", "bk1", me,
                  deposit_cents=20000, currency="inr",
                  payment_intent_id="pi_1", payment_status="paid")
    store.set_reminder_policy("bk1", reminder_minutes=30, confirm_customer=True,
                              business_name="Leopold Cafe")

    res = c.get("/v1/reservations").json()["reservations"]
    assert len(res) == 1
    assert res[0]["booking_id"] == "bk1" and res[0]["business_name"] == "Leopold Cafe"
    assert res[0]["deposit_cents"] == 20000

    monkeypatch.setattr(payments, "refund", lambda pid, reason="": {"id": "re_1", "status": "succeeded"})
    r = c.post("/v1/reservations/t1/bk1/cancel")
    assert r.status_code == 200 and r.json()["refunded"] is True
    b = bookings_for("t1").get("bk1")
    assert b.status == "cancelled" and b.payment_status == "refunded"

    # Cancelled: no longer coming up, listed among the earlier ones so the
    # customer can book the same place again.
    [after] = c.get("/v1/reservations").json()["reservations"]
    assert after["booking_id"] == "bk1" and after["status"] == "cancelled" and after["upcoming"] is False


def test_knowing_the_email_is_not_enough(home):
    """The hole this closes: any stranger could list a customer's bookings in
    every business, and cancel them, by sending that customer's email."""
    from workflows.bookings_store import bookings_for

    _provision("t1")
    _, owner = _browser()
    _seed("t1", "bk2", owner)

    stranger, _ = _browser()
    assert _listed(stranger, params={"email": EMAIL}) == []
    r = stranger.post("/v1/reservations/t1/bk2/cancel", json={"email": EMAIL})
    assert r.status_code == 403
    assert bookings_for("t1").get("bk2").status == "confirmed"


def test_knowing_the_user_id_is_not_enough(home):
    """A merchant sees the chat user id of every customer in the console. It
    must not work as a key to that customer's bookings in other businesses."""
    from surface.auth_deps import GUEST_COOKIE

    _provision("t1")
    _, owner = _browser()
    _seed("t1", "bk3", owner)

    merchant, _ = _browser()
    merchant.cookies.set(GUEST_COOKIE, owner)
    assert _listed(merchant, params={"user_id": owner}) == []
    assert merchant.post("/v1/reservations/t1/bk3/cancel").status_code == 403


def test_a_browser_keeps_its_identity_and_two_browsers_differ(home):
    a, a_id = _browser()
    _, b_id = _browser()
    assert a_id != b_id
    assert a.get("/v1/reservations/identity").json()["user_id"] == a_id
    # No identity at all: an empty list, never somebody's bookings.
    from surface.reservations import router
    app = FastAPI()
    app.include_router(router)
    _provision("t1")
    _seed("t1", "bk4", a_id)
    assert _listed(TestClient(app)) == []


def test_signed_in_email_reaches_bookings_from_another_device(home):
    """A Google session proves the email, so it lists that email's bookings
    even in a browser that did not make them."""
    from surface.auth_deps import SESSION_COOKIE, make_session_cookie

    _provision("t1")
    _provision("t2")
    _, phone = _browser()
    _seed("t1", "bk5", phone)
    _seed("t2", "bk6", phone, email="someone-else@example.com")

    laptop, _ = _browser()
    assert _listed(laptop) == []
    laptop.cookies.set(SESSION_COOKIE, make_session_cookie(EMAIL))
    assert _listed(laptop) == ["bk5"]
    assert laptop.post("/v1/reservations/t2/bk6/cancel").status_code == 403
    assert laptop.post("/v1/reservations/t1/bk5/cancel").status_code == 200


def test_a_booking_at_a_sample_shop_says_so(home):
    """Your bookings offered Google's review form for a sample made of a real
    place, for a visit that place never heard of."""
    from surface.admin import _load_meta, _save_meta

    _provision("demo")
    _save_meta("demo", {**_load_meta("demo"), "sample": True})
    _provision("real")
    c, uid = _browser()
    _seed("demo", "at-demo", uid)
    _seed("real", "at-real", uid)
    rows = c.get("/v1/reservations").json()["reservations"]
    assert {r["booking_id"]: r["sample"] for r in rows} == {"at-demo": True, "at-real": False}


def test_coming_up_first_then_earlier_latest_first(home, monkeypatch):
    """Your bookings shows what is coming up, soonest first, then what is
    behind it, latest first. A booking whose time has gone by must not sit
    under Coming up, where the customer could still be offered Change time."""
    from datetime import datetime, timezone
    from tenancy import clock

    _provision("t1")
    c, uid = _browser()
    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(2099, 1, 10, 6, 30, tzinfo=timezone.utc))  # noon in Pune
    store = _seed("t1", "later", uid)                                   # 1 January 2099
    store.move("later", "2099-01-20T10:00:00")
    for bid, slot in (("soon", "2099-01-12T10:00:00"), ("went", "2099-01-05T10:00:00"),
                      ("long", "2098-09-01T10:00:00")):
        store.upsert_confirmed(idempotency_key=bid, booking_id=bid, business_id="b", slot=slot,
                               user_contact=uid, status="confirmed", party_size=1)
    store.upsert_confirmed(idempotency_key="old", booking_id="old", business_id="b",
                           slot="2099-01-08T10:00:00", user_contact=uid, status="confirmed", party_size=1)
    store.cancel("old", "changed my mind")

    res = c.get("/v1/reservations").json()["reservations"]
    assert [(r["booking_id"], r["upcoming"]) for r in res] == [
        ("soon", True), ("later", True), ("old", False), ("went", False)]
    # More than 90 days back is not listed.
    assert "long" not in {r["booking_id"] for r in res}


def test_a_customer_moves_their_own_booking(home, monkeypatch):
    """Change time on Your bookings: only the browser that booked can move it,
    only to a time that is free, and the business is told in its feed."""
    from tenancy.notifications import list_notifications
    from workflows.bookings_store import bookings_for

    _provision("t1")
    owner, uid = _browser()
    stranger, _ = _browser()
    _seed("t1", "bk1", uid, customer_name="Meera")
    monkeypatch.setattr("workflows.activities.slot_capacity", lambda tid, slot, owner=False: 1)

    assert stranger.post("/v1/reservations/t1/bk1/move", json={"slot": "2099-01-01T21:00:00"}).status_code == 403
    assert owner.post("/v1/reservations/t1/bk1/move", json={"slot": "tomorrow"}).status_code == 422
    r = owner.post("/v1/reservations/t1/bk1/move", json={"slot": "2099-01-01T21:00:00"})
    assert r.status_code == 200 and bookings_for("t1").get("bk1").slot == "2099-01-01T21:00:00"
    [told] = [e for e in list_notifications("t1") if e["kind"] == "booking_moved"]
    assert told["title"].startswith("Meera moved their booking")

    # A second move to another time is a second line in the feed, not swallowed.
    owner.post("/v1/reservations/t1/bk1/move", json={"slot": "2099-01-01T22:00:00"})
    assert len([e for e in list_notifications("t1") if e["kind"] == "booking_moved"]) == 2

    # A full time is refused and the booking stays where it was.
    _seed("t1", "bk2", "someone-else")   # holds 2099-01-01T20:00:00
    assert owner.post("/v1/reservations/t1/bk1/move", json={"slot": "2099-01-01T20:00:00"}).status_code == 409
    assert bookings_for("t1").get("bk1").slot == "2099-01-01T22:00:00"
