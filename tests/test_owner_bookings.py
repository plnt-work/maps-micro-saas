"""What a business does with its own bookings: take one itself, cancel one,
move one, and record that someone did not come."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.test_slots import DAY, T10, TID, _at, _book, _install, _screen, home  # noqa: F401

ADMIN = {"Authorization": "Bearer tok"}
T1030 = f"{DAY}T10:30:00"


@pytest.fixture()
def c(home, monkeypatch):  # noqa: F811
    """The dashboard's routes for a clinic open 10 to 1 and 5 to 8, and every
    email the server sends."""
    from services import email
    from surface.admin_v2 import router

    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    _install("intake-clinic")
    sent: list[dict] = []
    monkeypatch.setattr(email, "send_email", lambda **kw: sent.append(kw) or True)
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app, headers=ADMIN)
    client.sent = sent
    return client


def _add(c: TestClient, **body):
    return c.post(f"/v1/admin/tenants/{TID}/bookings", json={"slot": T10, "name": "Meera Deshpande", **body})


def _customer_booking(email: str = "asha@example.com", slot: str = T10) -> str:
    return _book(slot, "web-asha", customer_name="Asha Kulkarni", customer_email=email)["booking_id"]


def _ledger(bid: str):
    from workflows.bookings_store import bookings_for
    return bookings_for(TID).get(bid)


def test_the_business_can_add_a_booking_it_took_itself(c):
    """Someone rings, or walks in. Until now the business had nowhere to put
    that, and its page went on offering the same time to everyone."""
    r = _add(c, phone="98765 43210", service="Knee pain therapy", note="  Rang at  nine ")
    assert r.status_code == 201, r.text
    b = r.json()
    assert (b["customer_name"], b["customer_phone"], b["status"]) == ("Meera Deshpande", "9876543210", "confirmed")
    assert b["notes"] == "For: Knee pain therapy\nRang at nine"
    assert b["vertical"] == "clinic"
    assert _screen()["10:00"] == 0 and _screen()["10:30"] == 1

    # It is held to the same rules as a customer's booking.
    full = _add(c, name="Rohan Patil")
    assert full.status_code == 409 and full.json()["detail"] == "That time is full, or has passed. Pick another."
    assert _add(c, name="  ").status_code == 422
    assert _add(c, slot="tomorrow at ten").status_code == 422
    assert _add(c, slot=T1030, phone="call me").status_code == 422
    # A walk in need not leave a number.
    assert _add(c, slot=T1030, name="Sunita Rao").status_code == 201


def test_two_calls_from_one_number_are_one_customer(c):
    _add(c, phone="+91 98765 43210")
    _add(c, slot=T1030, phone="+919876543210")
    _add(c, slot=f"{DAY}T11:00:00", name="Rohan Patil", phone="9000000001")
    users = c.get(f"/v1/admin/tenants/{TID}/users").json()["users"]
    assert sorted((u["name"], u["bookings"]) for u in users) == [("Meera Deshpande", 2), ("Rohan Patil", 1)]


def test_the_business_can_cancel_a_booking_and_the_customer_is_told(c, monkeypatch):
    from services import payments
    from workflows.bookings_store import bookings_for

    bid = _customer_booking()
    assert c.post(f"/v1/admin/tenants/{TID}/bookings/{bid}/cancel").json() == {"status": "cancelled", "refunded": False}
    assert _ledger(bid).status == "cancelled"
    assert _screen()["10:00"] == 1                      # the time is free again
    told = c.sent[-1]
    assert told["to"] == "asha@example.com" and "cancelled" in told["subject"]
    assert "Mon 5 Jan, 10:00 AM" in told["body"]
    # The business did it, so it is not sent a notice about it.
    assert c.get(f"/v1/admin/tenants/{TID}/notifications").json()["notifications"] == []
    assert c.post(f"/v1/admin/tenants/{TID}/bookings/bk_nothing/cancel").status_code == 404

    # A deposit that was paid goes back.
    refunds: list[str] = []
    monkeypatch.setattr(payments, "refund", lambda intent, reason="": refunds.append(intent) or {"id": "re_1", "status": "succeeded"})
    paid = _customer_booking(slot=T1030)
    store = bookings_for(TID)
    store.attach_deposit(paid, payment_intent_id="pi_1", deposit_cents=20000, currency="inr")
    store.set_payment(paid, payment_status="paid", status="confirmed")
    assert c.post(f"/v1/admin/tenants/{TID}/bookings/{paid}/cancel").json() == {"status": "cancelled", "refunded": True}
    assert refunds == ["pi_1"] and _ledger(paid).payment_status == "refunded"
    assert "deposit is on its way back" in c.sent[-1]["body"]


def test_the_business_can_move_a_booking_to_a_free_time(c, monkeypatch):
    from surface import payments as payments_surface

    restarted: list[tuple] = []

    async def record(*args):
        restarted.append(args)

    monkeypatch.setattr(payments_surface, "schedule_reminder", record)
    _install("intake-clinic", {"reminder_minutes": 60})
    bid, other = _customer_booking(), _customer_booking(email="", slot=T1030)

    def move(which: str, slot: str):
        return c.post(f"/v1/admin/tenants/{TID}/bookings/{which}/move", json={"slot": slot})

    # Somebody is already there at 10:30.
    assert move(bid, T1030).status_code == 409
    assert _ledger(bid).slot == T10 and restarted == [] and c.sent == []

    eleven = f"{DAY}T11:00:00"
    r = move(bid, eleven)
    assert r.status_code == 200 and r.json()["slot"] == eleven
    assert _screen()["10:00"] == 1 and _screen()["11:00"] == 0
    told = c.sent[-1]
    assert told["to"] == "asha@example.com"
    assert "from Mon 5 Jan, 10:00 AM to Mon 5 Jan, 11:00 AM" in told["body"]
    # The reminder is set again, for the new time.
    assert restarted == [(TID, bid, eleven, 60, "Sanjeevani")]

    # A time that has passed, a time that makes no sense, a booking that is gone.
    _at(monkeypatch, 2099, 1, 5, 5, 40)                 # 11:10 AM in India
    assert move(other, f"{DAY}T11:00:00").status_code == 409
    assert move(other, "after lunch").status_code == 422
    assert move("bk_nothing", f"{DAY}T17:00:00").status_code == 404
    c.post(f"/v1/admin/tenants/{TID}/bookings/{other}/cancel")
    assert move(other, f"{DAY}T17:00:00").status_code == 409
    assert _ledger(other).slot == T1030


def test_a_no_show_is_recorded_only_once_the_time_has_come(c, monkeypatch):
    bid, gone = _customer_booking(), _customer_booking(slot=T1030)

    def mark(no_show: bool, which: str = bid):
        return c.post(f"/v1/admin/tenants/{TID}/bookings/{which}/no-show", json={"no_show": no_show})

    assert mark(True).status_code == 409                # it is still to come
    assert _ledger(bid).status == "confirmed"
    _at(monkeypatch, 2099, 1, 5, 5, 40)                 # 11:10 AM, an hour after it
    assert mark(True).json()["status"] == "no_show"
    assert mark(True).status_code == 200                # saying it twice changes nothing
    assert mark(False).json()["status"] == "confirmed"

    c.post(f"/v1/admin/tenants/{TID}/bookings/{gone}/cancel")
    assert mark(True, gone).status_code == 409 and _ledger(gone).status == "cancelled"
    assert mark(True, "bk_nothing").status_code == 404


def test_came_or_did_not_come_once_the_time_has_come(c, monkeypatch):
    """Today asks after every visit that has gone by: came, or did not come.
    The mark is kept and shown, can be put right, and only a visit that
    happened can take one."""
    bid, gone = _customer_booking(), _customer_booking(slot=T1030)

    def mark(outcome: str, which: str = bid):
        return c.post(f"/v1/admin/tenants/{TID}/bookings/{which}/visit", json={"outcome": outcome})

    def state(r):
        return r.json()["status"], r.json()["came"]

    assert mark("came").status_code == 409              # it is still to come
    _at(monkeypatch, 2099, 1, 5, 5, 40)                 # 11:10 AM, an hour after it
    assert state(mark("came")) == ("confirmed", True)
    listed = c.get(f"/v1/admin/tenants/{TID}/bookings").json()["bookings"]
    assert [b["came"] for b in listed if b["booking_id"] == bid] == [True]
    assert state(mark("no_show")) == ("no_show", False)  # tapped the wrong one, put right
    assert state(mark("came")) == ("confirmed", True)
    assert state(mark("")) == ("confirmed", False)
    assert mark("maybe").status_code == 422

    c.post(f"/v1/admin/tenants/{TID}/bookings/{gone}/cancel")
    assert mark("came", gone).status_code == 409 and _ledger(gone).came_at is None


def test_numbers_count_who_did_not_come_on_the_day_of_the_visit(c, monkeypatch):
    """Booked long before, missed today: it counts today, not on the day it
    was booked."""
    bid = _customer_booking()
    _at(monkeypatch, 2099, 1, 5, 5, 40)
    c.post(f"/v1/admin/tenants/{TID}/bookings/{bid}/visit", json={"outcome": "no_show"})
    numbers = c.get(f"/v1/admin/tenants/{TID}/stats").json()
    assert numbers["days"][-1] == DAY
    assert numbers["no_shows"][-1] == 1 and sum(numbers["no_shows"]) == 1


# ─────────────────────────────────────────────── what people are written


@pytest.fixture()
def post(home, monkeypatch):  # noqa: F811
    """Every email the service sends, as it leaves for the mail provider."""
    import httpx
    from surface.admin import _load_meta, _save_meta

    monkeypatch.setenv("PLNT_CLOUD_RESEND_KEY", "re_test_key")
    _install("intake-clinic")
    meta = _load_meta(TID)
    meta["owner_email"] = "owner@sanjeevani.example"
    _save_meta(TID, meta)
    sent: list[dict] = []

    class Ok:
        status_code = 200
        text = ""

        def raise_for_status(self) -> None:
            pass

    monkeypatch.setattr(httpx, "post", lambda url, **kw: sent.append(kw["json"]) or Ok())
    return sent


def _asha() -> str:
    return _book(T10, "web-asha", customer_name="Asha Kulkarni", customer_email="asha@example.com",
                 customer_phone="9876543210", notes="For: Knee pain therapy\nAge: 42")["booking_id"]


def test_the_business_is_written_who_booked_in_a_persons_words(post):
    """The owner's email read "Booking bk_3f9a at Sanjeevani for
    2026-12-11T10:30:00 is confirmed": an id and a machine time, and nothing
    about who is coming."""
    from microagents.tools.notify import _notify_send, business_letter
    from tenancy.context import TenantContext

    bid = _asha()
    _notify_send(TenantContext(TID, "web-asha", "s1"), booking_id=bid, kind="booking_confirmed",
                 business_name="Sanjeevani", slot=T10)
    letter = post[-1]
    assert letter["to"] == ["owner@sanjeevani.example"]
    assert letter["subject"] == "Asha Kulkarni booked, Mon 5 Jan, 10:00 AM"
    assert letter["text"].splitlines()[:5] == [
        "Asha Kulkarni booked for Mon 5 Jan, 10:00 AM.", "Phone: 9876543210", "Email: asha@example.com",
        "For: Knee pain therapy", "Age: 42"]
    assert letter["text"].endswith(f"/console?tenant={TID}&tab=reservations&booking={bid}")
    assert "2099-01-05T" not in letter["subject"] + letter["text"]
    # A booking the ledger does not have has no letter to write.
    assert business_letter(TID, "bk_nothing", "booked") is None


def test_the_business_is_written_when_a_customer_cancels(post):
    from surface.reservations import cancel_booking
    from workflows.bookings_store import bookings_for

    bid = _asha()
    cancel_booking(TID, bookings_for(TID).get(bid), by="guest")
    assert post[-1]["to"] == ["owner@sanjeevani.example"]
    assert post[-1]["subject"] == "Asha Kulkarni cancelled their booking, Mon 5 Jan, 10:00 AM"


@pytest.mark.asyncio
async def test_a_customer_is_written_the_time_in_words_and_where_to_cancel(post):
    from workflows.activities import send_confirmation, send_reminder

    bid = _asha()
    await send_confirmation({"tenant_id": TID, "confirm_customer": True, "customer_email": "asha@example.com",
                             "business_name": "Sanjeevani", "slot": T10, "booking_id": bid})
    await send_reminder({"tenant_id": TID, "booking_id": bid, "business_name": "Sanjeevani"})
    confirmed, reminded = post[-2], post[-1]
    for letter in (confirmed, reminded):
        assert letter["to"] == ["asha@example.com"]
        assert "Mon 5 Jan, 10:00 AM" in letter["text"] and "2099-01-05T" not in letter["text"]
        # Where to cancel: the business's own page.
        assert letter["text"].rstrip().splitlines()[-1 if letter is reminded else -3] == f"http://localhost:5173/{TID}"
    assert reminded["subject"] == "Reminder: your booking at Sanjeevani"
