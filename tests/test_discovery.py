"""Phase 6 — map discovery. /v1/places/area returns only published, located
tenants, with bbox + vertical filtering."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.delenv("PLNT_CLOUD_PLACES_KEY", raising=False)
    from microagents import loader
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    for m in (tf, loader, bs):
        m.clear_cache()
    from surface.discovery import router
    app = FastAPI()
    app.include_router(router)
    yield TestClient(app)
    for m in (tf, loader, bs):
        m.clear_cache()


def _tenant(tid: str, *, published: bool, lat=None, lng=None, category="restaurant",
            verified: bool = True):
    from surface.admin import provision_tenant_record, _load_meta, _save_meta
    provision_tenant_record(tid, display_name=tid, extra={
        "business": {"name": tid, "lat": lat, "lng": lng, "category": category,
                     "place_id": f"p_{tid}", "address": "somewhere"},
    })
    meta = _load_meta(tid)
    meta["published"] = published
    if verified:
        meta["verification"] = {"status": "verified", "method": "email"}
    _save_meta(tid, meta)


def test_area_returns_only_published_located(client):
    _tenant("live", published=True, lat=18.9, lng=72.8)
    _tenant("draft", published=False, lat=18.9, lng=72.8)     # unpublished → hidden
    _tenant("noloc", published=True, lat=None, lng=None)       # no coords → hidden
    _tenant("unverified", published=True, lat=18.9, lng=72.8, verified=False)  # not verified → hidden

    names = {b["tenant_id"] for b in client.get("/v1/places/area").json()["businesses"]}
    assert names == {"live"}


def test_area_bbox_and_vertical_filter(client):
    _tenant("mumbai_food", published=True, lat=18.9, lng=72.8, category="restaurant")
    _tenant("delhi_food", published=True, lat=28.6, lng=77.2, category="restaurant")
    _tenant("mumbai_salon", published=True, lat=18.9, lng=72.8, category="salon")

    # bbox around Mumbai only.
    r = client.get("/v1/places/area", params={"bbox": "18.0,72.0,19.5,73.5"})
    assert {b["tenant_id"] for b in r.json()["businesses"]} == {"mumbai_food", "mumbai_salon"}

    # vertical filter.
    r = client.get("/v1/places/area", params={"vertical": "salon"})
    assert {b["tenant_id"] for b in r.json()["businesses"]} == {"mumbai_salon"}


def _day(d: int, h: int) -> dict:
    return {"day": d, "hour": h, "minute": 0}


# Mon to Sat, 10 to 1 and 5 to 8 (Google counts the week from Sunday).
CLINIC_HOURS = {"periods": [p for d in range(1, 7) for p in (
    {"open": _day(d, 10), "close": _day(d, 13)}, {"open": _day(d, 17), "close": _day(d, 20)})]}


def _clinic_with_agent(tid: str) -> None:
    import json
    import shutil
    from microagents import SKILLS_DIR, loader
    from surface.admin import _load_meta, _save_meta
    from tenancy.factory import for_tenant

    _tenant(tid, published=True, lat=18.5, lng=73.8, category="clinic")
    meta = _load_meta(tid)
    meta["business"]["hours"] = CLINIC_HOURS
    _save_meta(tid, meta)
    dest = for_tenant(tid).agents_dir / "intake-clinic@1.0.0"
    shutil.copytree(SKILLS_DIR / "intake-clinic", dest, dirs_exist_ok=True)
    (dest / "config.json").write_text(json.dumps({}), encoding="utf-8")
    loader.clear_cache()


def test_a_pin_carries_todays_first_free_times(client, monkeypatch):
    """The map's list sorts shops by their first free time and the card shows
    three. A time already gone by the shop's clock, or already booked, must not
    be offered there: the customer would tap it and be refused."""
    from datetime import datetime, timezone
    from microagents.tools.bookings import _bookings_upsert
    from tenancy import clock
    from tenancy.context import TenantContext

    _clinic_with_agent("clinic")
    # Monday 5 January 2099, 4:50 PM in Pune.
    monkeypatch.setattr(clock, "_utcnow", lambda: datetime(2099, 1, 5, 11, 20, tzinfo=timezone.utc))
    _bookings_upsert(TenantContext("clinic", "asha", "s-asha"), idempotency_key="asha:5pm",
                     business_id="b", slot="2099-01-05T17:00:00", user_contact="asha")

    pin = client.get("/v1/places/area").json()["businesses"][0]
    assert pin["kind"] == "clinic"
    assert pin["books"] is True and pin["book_label"] == "Book an appointment"
    assert pin["free"] == ["2099-01-05T17:30:00", "2099-01-05T18:00:00", "2099-01-05T18:30:00"]
    assert pin["hours"] == CLINIC_HOURS


def test_a_shop_without_a_booking_helper_shows_no_times(client):
    """A shop that cannot take a booking here gets no Book button and no
    times on the map, or the customer would be sent to a booking that fails."""
    _tenant("plain", published=True, lat=18.5, lng=73.8, category="clinic")
    pin = client.get("/v1/places/area").json()["businesses"][0]
    assert pin["books"] is False and pin["free"] == []


def test_a_sample_shop_says_so_on_the_map(client):
    """A made up shop for trying plnt sat on the map like a real business."""
    from surface.admin import _load_meta, _save_meta

    _tenant("real", published=True, lat=18.9, lng=72.8)
    _tenant("sample", published=True, lat=18.9, lng=72.8)
    _save_meta("sample", {**_load_meta("sample"), "sample": True})
    cards = {b["tenant_id"]: b["sample"] for b in client.get("/v1/places/area").json()["businesses"]}
    assert cards == {"real": False, "sample": True}
