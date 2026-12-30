"""A slot holds as many bookings as it has places, and no more: what is
offered, what the page's booking screen is told, and what the ledger refuses."""
from __future__ import annotations

import json
import threading
import time
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

TID = "sanjeevani"
DAY = "2099-01-05"        # a Monday
T10 = f"{DAY}T10:00:00"


def _day(d: int, h: int) -> dict:
    return {"day": d, "hour": h, "minute": 0}


# Mon to Sat, 10 to 1 and 5 to 8 (Google counts the week from Sunday).
CLINIC_HOURS = {"periods": [p for d in range(1, 7) for p in (
    {"open": _day(d, 10), "close": _day(d, 13)}, {"open": _day(d, 17), "close": _day(d, 20)})]}


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    from microagents import loader
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    for m in (tf, loader, bs):
        m.clear_cache()
    from surface.admin import provision_tenant_record
    provision_tenant_record(TID, display_name=TID, extra={
        "business": {"name": "Sanjeevani", "category": "clinic", "hours": CLINIC_HOURS},
        "verification": {"status": "verified"}})
    yield tmp_path
    for m in (tf, loader, bs):
        m.clear_cache()


def _install(slug: str, config: dict | None = None) -> None:
    import shutil
    from microagents import SKILLS_DIR, loader
    from tenancy.factory import for_tenant

    dest = for_tenant(TID).agents_dir / f"{slug}@1.0.0"
    shutil.copytree(SKILLS_DIR / slug, dest, dirs_exist_ok=True)
    (dest / "config.json").write_text(json.dumps(config or {}), encoding="utf-8")
    loader.clear_cache()


def _book(slot: str, who: str, **kw) -> dict:
    """A booking written the way both the model's tool call and the page's
    form write it."""
    from microagents.tools.bookings import _bookings_upsert
    from tenancy.context import TenantContext

    return _bookings_upsert(TenantContext(TID, who, f"s-{who}"),
                            idempotency_key=f"{who}:{slot}", business_id="b", slot=slot,
                            user_contact=who, **kw)


def _at(monkeypatch, *utc) -> None:
    """Set the present to this instant, given in UTC."""
    from tenancy import clock
    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(*utc, tzinfo=timezone.utc))


def _set_business(**fields) -> None:
    from surface.admin import _load_meta, _save_meta
    meta = _load_meta(TID)
    meta["business"].update(fields)
    _save_meta(TID, meta)


async def _offered(slug: str) -> list:
    from workflows.activities import real_availability
    return (await real_availability({"tenant_id": TID, "slug": slug, "date": DAY}))["slots"]


def _screen() -> dict[str, int]:
    from surface.storefront import router
    app = FastAPI()
    app.include_router(router)
    r = TestClient(app).get(f"/v1/tenants/{TID}/slots", params={"date": DAY})
    assert r.status_code == 200, r.text
    return {s["time"][11:16]: s["left"] for s in r.json()["slots"]}


@pytest.mark.asyncio
async def test_hours_not_set_on_the_agent_follow_the_business_profile(home):
    """The clinic agent has no hours of its own. It used to offer a guessed
    lunch and dinner (12:00, 13:30, 19:00 and on to 22:00) whatever the
    clinic's real hours were."""
    _install("intake-clinic")
    times = [s[11:16] for s in await _offered("intake-clinic")]
    assert times == ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30",
                     "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"]


@pytest.mark.asyncio
async def test_a_booked_time_is_not_offered_again(home):
    """The bug: slots came from the hours alone, so the same time was offered
    to every customer however many had booked it."""
    _install("intake-clinic")
    assert _book(T10, "asha")["status"] == "confirmed"
    assert T10 not in await _offered("intake-clinic")
    screen = _screen()
    assert screen["10:00"] == 0 and screen["10:30"] == 1


def test_the_ledger_refuses_the_booking_that_would_overfill_a_slot(home):
    """Two customers can both be looking at a free 10:00. Whoever books
    second must be told, and must not get a booking."""
    from workflows.bookings_store import bookings_for

    _install("intake-clinic")
    first = _book(T10, "asha")
    second = _book(T10, "ravi")
    assert second == {"booking_id": "", "status": "slot_full", "was_new": False}
    assert bookings_for(TID).list_all()[1] == 1
    # A retry of the booking that is already in is not a second booking.
    assert _book(T10, "asha")["booking_id"] == first["booking_id"]


@pytest.mark.asyncio
async def test_a_restaurant_time_takes_five_tables_unless_the_owner_says_otherwise(home):
    slot = f"{DAY}T12:00:00"
    _install("booking-restaurant", {"open_hours": {"mon": [["12:00", "14:00"]]}, "turn_minutes": 60})
    for n in range(5):
        assert _book(slot, f"guest{n}")["status"] == "confirmed"
        assert (slot in await _offered("booking-restaurant")) is (n < 4)
    assert _book(slot, "guest5")["status"] == "slot_full"

    _install("booking-restaurant", {"open_hours": {"mon": [["12:00", "14:00"]]}, "turn_minutes": 60,
                                    "capacity_per_slot": 7})
    assert slot in await _offered("booking-restaurant")
    assert _screen()["12:00"] == 2


@pytest.mark.asyncio
async def test_a_salon_time_is_free_until_every_stylist_is_booked(home):
    hours = {"mon": [["10:00", "12:00"]]}
    _install("booking-salon", {"services": [{"name": "Haircut", "duration_min": 60}],
                               "stylists": [{"name": "Priya", "hours": hours}, {"name": "Meera", "hours": hours}]})
    assert _book(T10, "asha")["status"] == "confirmed"
    assert T10 in [s["time"] for s in await _offered("booking-salon")]
    assert _book(T10, "ravi")["status"] == "confirmed"
    assert T10 not in [s["time"] for s in await _offered("booking-salon")]
    assert _book(T10, "kiran")["status"] == "slot_full"


@pytest.mark.asyncio
async def test_a_cancelled_booking_gives_its_place_back(home):
    from workflows.bookings_store import bookings_for

    _install("intake-clinic")
    bid = _book(T10, "asha")["booking_id"]
    bookings_for(TID).cancel(bid, "changed plans")
    assert T10 in await _offered("intake-clinic")
    assert _book(T10, "ravi")["status"] == "confirmed"


def test_an_unpaid_deposit_holds_its_time_for_a_while_not_for_ever(home, monkeypatch):
    """A customer who starts a deposit and walks away must not block the time
    for everyone after them."""
    from workflows import bookings_store as bs

    _install("intake-clinic")
    bid = _book(T10, "asha")["booking_id"]
    bs.bookings_for(TID).attach_deposit(bid, payment_intent_id="pi_1", deposit_cents=20000, currency="inr")
    assert _book(T10, "ravi")["status"] == "slot_full"          # still inside the hold

    later = time.time() + bs.HOLD_SECONDS + 1
    monkeypatch.setattr(bs.time, "time", lambda: later)
    assert _book(T10, "ravi")["status"] == "confirmed"


def test_two_customers_taking_the_last_place_at_once(home):
    """The count and the insert are one step. Counting first and inserting
    after would let both through."""
    from workflows.bookings_store import SlotFull, bookings_for

    store = bookings_for(TID)
    start, results = threading.Barrier(8), []

    def take(n: int) -> None:
        start.wait()
        try:
            store.upsert_confirmed(idempotency_key=f"k{n}", booking_id=f"bk{n}", business_id="b",
                                   slot=T10, user_contact=f"u{n}", capacity=1)
            results.append("in")
        except SlotFull:
            results.append("full")

    threads = [threading.Thread(target=take, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["full"] * 7 + ["in"]
    assert store.list_all()[1] == 1


def test_a_time_no_agent_lists_is_not_held_to_a_limit(home):
    """Only a slot from the schedule has a known number of places. A booking
    at any other time (an older flow, a provider's own slot) is let through."""
    _install("intake-clinic")
    odd = f"{DAY}T03:15:00"
    assert _book(odd, "asha")["status"] == "confirmed"
    assert _book(odd, "ravi")["status"] == "confirmed"


@pytest.mark.parametrize("category, books_as", [
    ("Acupressure clinic", "intake-clinic"),
    ("Restaurant", "booking-restaurant"),
    # A kind no agent is made for keeps the plain order.
    ("Law firm", "booking-restaurant"),
])
def test_a_business_books_with_the_agent_made_for_its_kind(home, category, books_as):
    """An owner can add more than one agent that takes bookings. The page books
    with the first. A clinic that also added the table booking agent must go
    on offering a clinic's times, not a table every ninety minutes."""
    from surface.admin import _load_meta, _save_meta
    from surface.storefront import router

    meta = _load_meta(TID)
    meta["business"]["category"] = category
    _save_meta(TID, meta)
    _install("booking-restaurant", {"open_hours": {"mon": [["12:00", "14:00"]]}, "turn_minutes": 60})
    _install("intake-clinic")
    _install("enquiry-generic")
    app = FastAPI()
    app.include_router(router)
    c = TestClient(app)

    agents = c.get(f"/v1/tenants/{TID}/storefront").json()["agents"]
    assert next(a["slug"] for a in agents if a["books"]) == books_as
    assert c.get(f"/v1/tenants/{TID}/slots?date={DAY}").json()["agent"] == books_as
    # Every agent is still there: the order changed, nothing was dropped.
    assert sorted(a["slug"] for a in agents) == ["booking-restaurant", "enquiry-generic", "intake-clinic"]


def test_an_enquiry_agent_does_not_make_a_business_bookable(home):
    from surface.storefront import router
    from workflows.activities import booking_slugs

    _install("enquiry-generic")
    assert booking_slugs(TID) == []
    app = FastAPI()
    app.include_router(router)
    c = TestClient(app)
    assert c.get(f"/v1/tenants/{TID}/slots", params={"date": DAY}).status_code == 404
    assert c.get(f"/v1/tenants/{TID}/slots", params={"date": "next monday"}).status_code == 422


def test_the_customers_answers_travel_with_the_booking(home):
    from workflows.bookings_store import bookings_for

    _install("intake-clinic")
    bid = _book(T10, "asha", customer_name="Asha Kulkarni", notes="Age: 42\nWhat is the problem?: knee pain")["booking_id"]
    b = bookings_for(TID).get(bid)
    assert b.notes == "Age: 42\nWhat is the problem?: knee pain" and b.customer_name == "Asha Kulkarni"


@pytest.mark.asyncio
async def test_hours_an_owner_sets_are_what_the_page_shows_and_what_can_be_booked(home, monkeypatch):
    """Opening hours came from the Google listing and could not be changed
    anywhere: a clinic that shut an hour early went on being booked for it."""
    from surface.admin_v2 import router

    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    app = FastAPI()
    app.include_router(router)
    c = TestClient(app, headers={"Authorization": "Bearer tok"})
    _install("intake-clinic")
    week = {"mon": [["16:00", "18:00"], ["09:00", "11:00"]], "tue": [["09:00", "11:30"]], "sun": []}

    saved = c.patch(f"/v1/admin/tenants/{TID}/business", json={"open_hours": week})
    assert saved.status_code == 200, saved.text
    b = saved.json()
    # What is read back is what was set, each day in order, closed days left out.
    assert b["open_hours"] == {"mon": [["09:00", "11:00"], ["16:00", "18:00"]], "tue": [["09:00", "11:30"]]}
    assert b["hours"]["weekday_descriptions"] == [
        "Monday: 9:00 AM to 11:00 AM, 4:00 PM to 6:00 PM", "Tuesday: 9:00 AM to 11:30 AM",
        "Wednesday: Closed", "Thursday: Closed", "Friday: Closed", "Saturday: Closed", "Sunday: Closed"]
    assert {"open": {"day": 1, "hour": 16, "minute": 0}, "close": {"day": 1, "hour": 18, "minute": 0}} in b["hours"]["periods"]
    assert len(b["hours"]["periods"]) == 3

    # The clinic agent has no hours of its own, so the times it offers follow.
    assert [s[11:16] for s in await _offered("intake-clinic")] == [
        "09:00", "09:30", "10:00", "10:30", "16:00", "16:30", "17:00", "17:30"]

    for nonsense in ({"mon": [["18:00", "09:00"]]}, {"mon": [["09:00", "12:00"], ["11:00", "13:00"]]},
                     {"someday": [["09:00", "12:00"]]}, {"mon": [["9am", "12pm"]]}, {"mon": [["09:00"]]},
                     {"mon": [["24:00", "25:00"]]}):
        assert c.patch(f"/v1/admin/tenants/{TID}/business", json={"open_hours": nonsense}).status_code == 422, nonsense
    assert c.get(f"/v1/admin/tenants/{TID}/business").json()["open_hours"] == b["open_hours"]


@pytest.mark.asyncio
async def test_a_salon_nobody_has_set_up_yet_keeps_the_business_hours(home):
    """A salon agent added at sign up, with no one named on it yet, offered a
    guessed week (Monday to Saturday, 10 to 6) whatever the salon's hours were."""
    _install("booking-salon")
    times = [s["time"][11:16] for s in await _offered("booking-salon")]
    # The business in these tests is open 10 to 1 and 5 to 8.
    assert times[0] == "10:00" and "13:00" not in times and "14:15" not in times
    assert any(t.startswith("17:") for t in times) and all(t < "20:00" for t in times)
    # Once the owner names who works when, that is what is offered.
    _install("booking-salon", {"services": [{"name": "Cut", "duration_min": 60}],
                               "stylists": [{"name": "Rekha", "hours": {"mon": [["14:00", "16:00"]]}}]})
    assert [s["time"][11:16] for s in await _offered("booking-salon")] == ["14:00", "15:00"]


def test_no_deposit_is_named_while_no_payment_can_be_taken(home, monkeypatch):
    """The booking screen told the customer a deposit would hold their time,
    and then none was asked for."""
    from workflows.activities import day_slots

    _install("booking-restaurant", {"open_hours": {"mon": [["12:00", "14:00"]]}, "turn_minutes": 60,
                                    "deposit_cents": 20000})
    monkeypatch.delenv("STRIPE_SECRET_KEY", raising=False)
    assert day_slots(TID, "booking-restaurant", DAY)["deposit_cents"] == 0
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_for_this_test")
    assert day_slots(TID, "booking-restaurant", DAY)["deposit_cents"] == 20000


# ─────────────────────────────────────────────── the business's own clock


ALL_DAY = ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30",
           "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"]


@pytest.mark.asyncio
async def test_a_time_that_has_passed_at_the_business_is_not_offered(home, monkeypatch):
    """The chat offered every time of the day whatever the hour, and the page
    left it to the customer's own clock."""
    _install("intake-clinic")
    _at(monkeypatch, 2099, 1, 5, 5, 40)          # 11:10 AM on the day, in India
    assert [s[11:16] for s in await _offered("intake-clinic")] == ALL_DAY[3:]
    assert list(_screen()) == ALL_DAY[3:]
    # The same instant is 00:40 AM in New York, where nothing has passed yet.
    _set_business(tz="America/New_York")
    assert [s[11:16] for s in await _offered("intake-clinic")] == ALL_DAY
    # The day before is over for a business in India, and the day after is whole.
    _set_business(tz="Asia/Kolkata")
    _at(monkeypatch, 2099, 1, 6, 5, 40)
    assert await _offered("intake-clinic") == []
    _at(monkeypatch, 2099, 1, 4, 5, 40)
    assert [s[11:16] for s in await _offered("intake-clinic")] == ALL_DAY


def test_a_time_that_has_passed_cannot_be_booked(home, monkeypatch):
    """Not offering it is not enough: the page sends whatever time it is told."""
    _install("intake-clinic")
    _at(monkeypatch, 2099, 1, 5, 5, 40)          # 11:10 AM in India
    assert _book(f"{DAY}T11:00:00", "late")["status"] == "slot_full"
    assert _book(f"{DAY}T11:30:00", "on-time")["status"] == "confirmed"


@pytest.mark.asyncio
async def test_a_day_the_business_is_closed_offers_nothing_and_takes_no_booking(home):
    _install("intake-clinic")
    _set_business(closed_dates=[DAY])
    assert await _offered("intake-clinic") == []
    assert _screen() == {}
    assert _book(T10, "asha")["status"] == "slot_full"
    # The next day is not touched by it.
    from workflows.activities import real_availability
    tuesday = await real_availability({"tenant_id": TID, "slug": "intake-clinic", "date": "2099-01-06"})
    assert len(tuesday["slots"]) == 12
    assert _book("2099-01-06T10:00:00", "asha")["status"] == "confirmed"


@pytest.mark.asyncio
async def test_a_day_the_owner_stops_taking_bookings_on_offers_nothing_until_they_start_again(home):
    """A busy owner had no way to stop new bookings for the day but to mark
    it closed, and the page then told customers the business was closed."""
    _install("intake-clinic")
    _set_business(paused_on=DAY)
    assert await _offered("intake-clinic") == []
    assert _book(T10, "asha")["status"] == "slot_full"
    from workflows.activities import closed_dates
    from surface.admin import _load_meta
    assert closed_dates(_load_meta(TID)["business"]) == []   # the page still shows it open
    _set_business(paused_on="")
    assert len(await _offered("intake-clinic")) == 12
    assert _book(T10, "asha")["status"] == "confirmed"


def test_the_owner_still_has_the_paused_day_for_walk_ins(home, monkeypatch):
    """Stopping bookings turned the owner's own walk ins and moves away as a
    full time, and their Today screen showed no free times."""
    from surface.admin import _load_meta, _save_meta
    from surface.auth_deps import SESSION_COOKIE, make_session_cookie
    from surface.storefront import router
    from workflows.activities import slot_capacity

    _install("intake-clinic")
    _set_business(paused_on=DAY)
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "test-secret")
    meta = _load_meta(TID)
    meta["owner_email"] = "owner@clinic.test"
    _save_meta(TID, meta)
    assert slot_capacity(TID, T10) == 0
    assert slot_capacity(TID, T10, owner=True) == 1
    app = FastAPI()
    app.include_router(router)
    times = lambda c, **q: c.get(f"/v1/tenants/{TID}/slots", params={"date": DAY, **q}).json()["slots"]  # noqa: E731
    owner, someone = TestClient(app), TestClient(app)
    owner.cookies.set(SESSION_COOKIE, make_session_cookie("owner@clinic.test"))
    someone.cookies.set(SESSION_COOKIE, make_session_cookie("someone@else.test"))
    assert len(times(owner, owner=1)) == 12
    # Their own page shows them what customers see: times there would read as
    # a switch that did nothing.
    assert times(owner) == []
    assert times(someone, owner=1) == [] and times(TestClient(app), owner=1) == []


def test_the_chat_takes_today_from_the_business_clock(home):
    from tenancy import clock
    from workflows.session import local_date_iso

    # 20:00 UTC on the 10th is 01:30 on the 11th in India, and 15:00 on the 10th in New York.
    late = datetime(2026, 12, 10, 20, 0, tzinfo=timezone.utc)
    assert local_date_iso(late, 330) == "2026-12-11"
    assert local_date_iso(late, 0) == "2026-12-10"
    assert local_date_iso(datetime(2026, 12, 10, 3, 0, tzinfo=timezone.utc), -300) == "2026-12-09"
    assert clock.offset_minutes(TID) == 330
    _set_business(tz="Asia/Kathmandu")
    assert clock.offset_minutes(TID) == 345


def test_the_booking_fee_is_the_one_the_page_names_for_the_service(home, monkeypatch):
    """One amount on the booking agent was charged for every booking, whatever
    was booked. The fee now sits on each line of the price list."""
    from surface.admin import _load_meta, _save_meta
    from surface.storefront import router
    from tenancy import page
    from workflows.activities import day_slots

    _install("booking-restaurant", {"open_hours": {"mon": [["12:00", "14:00"]]}, "turn_minutes": 60,
                                    "deposit_cents": 20000})
    _save_meta(TID, page.apply_ops(_load_meta(TID), [{"op": "add_section", "type": "services", "data": {
        "items": [{"name": "Table for two", "fee": "₹300"}, {"name": "Bar seat", "price": "₹500"}]}}], 0))
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_for_this_test")

    def fee(service: str) -> int:
        return day_slots(TID, "booking-restaurant", DAY, service_name=service)["deposit_cents"]

    assert fee("Table for two") == 30000
    assert fee("  table FOR two ") == 30000
    assert fee("Bar seat") == 0           # a line with no fee costs nothing to book
    assert fee("") == 20000               # no line picked: the agent's own amount
    assert fee("Birthday cake") == 20000  # a line the page does not list, the same

    app = FastAPI()
    app.include_router(router)
    r = TestClient(app).get(f"/v1/tenants/{TID}/slots", params={"date": DAY, "service": "Table for two"})
    assert r.status_code == 200 and r.json()["deposit_cents"] == 30000, r.text


def test_the_party_sizes_an_owner_sets_hold_without_hours_of_their_own(home):
    """A restaurant that left its hours to the business profile had its
    party sizes thrown away with them: one to eight, whatever it said."""
    from channels.web_ws import _booking_request
    from workflows.activities import day_slots, party_range

    _install("booking-restaurant", {"party_min": 2, "party_max": 12})
    assert party_range("booking-restaurant", {"party_min": 2, "party_max": 12}) == [2, 12]
    assert day_slots(TID, "booking-restaurant", DAY, party_size=10)["left"]   # within 2 to 12
    req, problem = _booking_request(TID, {"slot": T10, "phone": "9876543210", "agent": "booking-restaurant",
                                          "party_size": 10})
    assert problem == "" and req["party_size"] == 10
    assert _booking_request(TID, {"slot": T10, "phone": "9876543210", "agent": "booking-restaurant",
                                  "party_size": 1})[1] == "this place takes bookings for 2 to 12 people"


@pytest.mark.asyncio
async def test_a_business_of_a_kind_it_typed_itself_books_by_appointment(home):
    """A tailor or a tuition class could name its own kind, and then no agent
    could take its bookings: the three were for tables, salons and clinics."""
    from surface.admin import _load_meta, _save_meta
    from workflows.activities import booking_slugs, day_slots
    from workflows.session import _booking_agent

    meta = _load_meta(TID)
    meta["business"]["category"] = "Tailor"
    _save_meta(TID, meta)
    _install("booking-appointments", {"turn_minutes": 30, "capacity_per_slot": 1})
    _install("enquiry-generic")

    assert booking_slugs(TID) == ["booking-appointments"]
    assert _booking_agent(["enquiry-generic", "booking-appointments"]) == "booking-appointments"
    # Inside the business's own hours (Monday 10 to 1 and 5 to 8), every half hour.
    times = [t[11:16] for t in day_slots(TID, "booking-appointments", DAY)["left"]]
    assert times[:3] == ["10:00", "10:30", "11:00"] and "12:30" in times and "13:00" not in times
    assert [s[11:16] if isinstance(s, str) else s for s in (await _offered("booking-appointments"))][:1] == ["10:00"]
