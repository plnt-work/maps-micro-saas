"""The owner's stats: what customers did on the page, counted per day, and the
numbers the dashboard is drawn from."""
from __future__ import annotations

import time
from datetime import date, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN = {"Authorization": "Bearer tok"}
TID = "sanjeevani"


@pytest.fixture()
def c(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    for m in (tf, bs):
        m.clear_cache()
    from surface.admin import provision_tenant_record
    from surface.admin_v2 import router as admin
    from surface.storefront import router as storefront
    provision_tenant_record(TID, display_name=TID, extra={"business": {"name": "Sanjeevani"}})
    provision_tenant_record("empty", display_name="empty")
    app = FastAPI()
    app.include_router(admin)
    app.include_router(storefront)
    yield TestClient(app)
    for m in (tf, bs):
        m.clear_cache()


def _today() -> date:
    """Today at the business, which is how its days are counted."""
    from tenancy import clock
    return clock.now(TID).date()


def _day(back: int) -> str:
    return (_today() - timedelta(days=back)).isoformat()


def _stats(c: TestClient, tid: str = TID, **params) -> dict:
    r = c.get(f"/v1/admin/tenants/{tid}/stats", headers=ADMIN, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _booking(key: str, slot: str, *, made_days_ago: int = 0, status: str = "confirmed", **kw) -> None:
    """A ledger row, with its creation time moved back when asked."""
    from workflows.bookings_store import bookings_for

    store = bookings_for(TID)
    store.upsert_confirmed(idempotency_key=key, booking_id=f"bk_{key}", business_id="b", slot=slot,
                           user_contact=kw.pop("who", f"web-{key}"), **kw)
    if status == "cancelled":
        store.cancel(f"bk_{key}", "changed plans")
    if made_days_ago:
        with store._connect() as cx:
            cx.execute("UPDATE bookings SET created_at = ? WHERE booking_id = ?",
                       (time.time() - made_days_ago * 86400, f"bk_{key}"))


def test_what_a_customer_does_on_the_page_is_counted_by_day(c):
    for kind in ("view", "view", "view", "call", "book"):
        assert c.post(f"/v1/tenants/{TID}/seen", json={"kind": kind}).status_code == 204
    s = _stats(c)
    assert s["days"][-1] == _today().isoformat() and len(s["days"]) == 30
    assert s["views"][-1] == 3 and sum(s["views"]) == 3
    assert s["this_week"]["views"] == 3 and s["this_week"]["taps"] == 2
    assert s["taps"] == {"book": 1, "ask": 0, "call": 1, "directions": 0, "whatsapp": 0, "link": 0}


def test_only_known_events_on_a_real_business_are_counted(c):
    """The route is open to the world. It takes a fixed set of words and
    nothing else, and never makes a counter for a business that is not there."""
    from tenancy import stats

    assert c.post(f"/v1/tenants/{TID}/seen", json={"kind": "drop table"}).status_code == 422
    assert c.post(f"/v1/tenants/{TID}/seen", json={}).status_code == 422
    assert c.post("/v1/tenants/nobody/seen", json={"kind": "view"}).status_code == 404
    assert c.post("/v1/tenants/empty/seen", json={"kind": "view"}).status_code == 404
    assert stats.daily(TID, "2000-01-01") == {}
    assert _stats(c, "empty")["this_week"] == {"views": 0, "taps": 0, "bookings": 0, "chats": 0, "customers": 0}


def test_this_week_is_set_against_the_week_before(c):
    from tenancy import stats

    for back, n in ((0, 4), (6, 2), (7, 5), (13, 1), (14, 9)):
        for _ in range(n):
            stats.count(TID, "view", _day(back))
    _booking("a", "2099-01-01T10:00:00")
    _booking("b", "2099-01-01T10:30:00", made_days_ago=3, who="web-a")       # the same customer again
    _booking("c", "2099-01-01T11:00:00", made_days_ago=9)
    s = _stats(c)
    assert s["this_week"]["views"] == 6 and s["last_week"]["views"] == 6      # day 14 is outside both
    assert s["this_week"]["bookings"] == 2 and s["last_week"]["bookings"] == 1
    assert s["this_week"]["customers"] == 1 and s["last_week"]["customers"] == 1
    assert s["bookings"][-1] == 1 and s["bookings"][-4] == 1 and s["bookings"][-10] == 1


def test_one_business_never_sees_anothers_numbers(c):
    from surface.admin import provision_tenant_record
    from tenancy import stats

    provision_tenant_record("annapurna", display_name="annapurna", extra={"business": {"name": "Annapurna"}})
    stats.count("annapurna", "view")
    assert _stats(c)["this_week"]["views"] == 0
    assert _stats(c, "annapurna")["this_week"]["views"] == 1


def test_next_bookings_and_the_services_booked_most(c):
    soon = (datetime.now() + timedelta(hours=2)).isoformat(timespec="seconds")
    later = (datetime.now() + timedelta(days=2)).isoformat(timespec="seconds")
    gone = (datetime.now() - timedelta(hours=2)).isoformat(timespec="seconds")
    _booking("later", later, customer_name="Ravi Joshi", notes="For: Knee pain therapy\nAge: 42")
    _booking("soon", soon, customer_email="asha@example.com", notes="For: Sujok therapy")
    _booking("gone", gone, notes="For: Knee pain therapy")
    _booking("off", (datetime.now() + timedelta(days=3)).isoformat(timespec="seconds"),
             status="cancelled", notes="For: Sujok therapy")
    _booking("plain", "2099-06-01T10:00:00")
    s = _stats(c)
    assert [(b["booking_id"], b["name"], b["service"]) for b in s["upcoming"]] == [
        ("bk_soon", "asha@example.com", "Sujok therapy"),
        ("bk_later", "Ravi Joshi", "Knee pain therapy"),
        ("bk_plain", "", ""),
    ]
    assert s["upcoming_total"] == 3
    # A cancelled booking does not make a service look popular.
    assert s["top_services"] == [{"name": "Knee pain therapy", "count": 2}, {"name": "Sujok therapy", "count": 1}]


def test_the_stats_are_the_owners_alone_and_the_span_is_bounded(c):
    assert c.get(f"/v1/admin/tenants/{TID}/stats").status_code == 401
    assert c.get("/v1/admin/tenants/nobody/stats", headers=ADMIN).status_code == 404
    assert len(_stats(c, days=5000)["days"]) == 90
    assert len(_stats(c, days=1)["days"]) == 14


def test_a_page_view_is_counted_on_the_business_day(c, monkeypatch):
    """Days were the server's: a view at 01:30 AM in India went to the day before."""
    from datetime import timezone
    from tenancy import clock, stats

    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(2026, 12, 10, 20, 0, tzinfo=timezone.utc))
    assert c.post(f"/v1/tenants/{TID}/seen", json={"kind": "view"}).status_code == 204
    assert stats.daily(TID, "2026-12-01") == {"2026-12-11": {"view": 1}}
    s = _stats(c)
    assert s["days"][-1] == "2026-12-11" and s["views"][-1] == 1
