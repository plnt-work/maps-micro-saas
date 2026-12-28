"""Public storefront endpoint — business card + installed/enabled agents.

Contract consumed by Agent A3's consumer map:
    GET /v1/tenants/{tid}/storefront →
    {"tenant_id", "business": {...}|null, "agents": [{slug,display_name,vertical}]}
"""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token"
AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
TID = "bakasur"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", ADMIN_TOKEN)

    from tenancy import factory as tf
    from microagents import loader
    for mod in (tf, loader):
        mod.clear_cache()

    from surface.admin_v2 import router as admin_v2_router
    from surface.storefront import router as storefront_router
    app = FastAPI()
    app.include_router(admin_v2_router)
    app.include_router(storefront_router)
    yield TestClient(app), tmp_path

    for mod in (tf, loader):
        mod.clear_cache()


def _provision(business: dict | None):
    from surface.admin import provision_tenant_record
    # Approved: these tests are about what a customer is shown.
    extra = {"owner_email": "m@x.com", "verification": {"status": "verified"}}
    if business is not None:
        extra["business"] = business
    provision_tenant_record(TID, display_name="Bakasur", extra=extra)


def test_storefront_404_for_unknown_tenant(client):
    c, _ = client
    r = c.get("/v1/tenants/nope/storefront")
    assert r.status_code == 404


def test_storefront_business_and_no_agents(client):
    c, _ = client
    _provision({
        "place_id": "p1", "name": "Bakasur",
        "address": "12 MG Rd, Bengaluru", "lat": 12.97, "lng": 77.59,
    })
    r = c.get(f"/v1/tenants/{TID}/storefront")
    assert r.status_code == 200
    body = r.json()
    assert body["tenant_id"] == TID
    assert set(body) == {"tenant_id", "business", "agents", "faq_questions", "page"}
    biz = body["business"]
    # Rich hybrid profile: merchant-editable seed + live Google fields. With no
    # Places key in tests, live fields degrade to null/empty (not fabricated).
    assert {"name", "address", "lat", "lng", "category",
            "phone", "website", "summary", "hours",
            "rating", "user_rating_count", "photos"} <= set(biz)
    assert biz["name"] == "Bakasur"
    assert biz["lat"] == 12.97 and biz["lng"] == 77.59
    assert biz["rating"] is None and biz["photos"] == []
    assert body["agents"] == []


def test_storefront_merges_live_google_fields(client, monkeypatch):
    """Rating/photos come from live Place Details (never persisted) and are
    layered over the stored seed; photos are exposed as proxied URLs."""
    c, _ = client
    _provision({
        "place_id": "gp1", "name": "Bakasur", "address": "12 MG Rd", "lat": 1.0, "lng": 2.0,
    })

    from services.places import PlaceDetails
    import surface.storefront as sf

    fake = PlaceDetails(
        place_id="gp1", name="Bakasur", address="12 MG Rd", latitude=1.0, longitude=2.0,
        types=["restaurant"], category="Restaurant", phone="+91 22 1234",
        website="https://bakasur.example", price_level="PRICE_LEVEL_MODERATE",
        summary="Legendary rolls.", hours={"weekday_descriptions": ["Mon: 9–9"], "periods": [], "open_now": True},
        rating=4.6, user_rating_count=812,
        photos=[{"name": "places/gp1/photos/a", "width": 800, "height": 600, "attribution": "A"}],
    )
    monkeypatch.setattr(sf, "_live_details", lambda pid: fake if pid == "gp1" else None)

    biz = c.get(f"/v1/tenants/{TID}/storefront").json()["business"]
    assert biz["rating"] == 4.6 and biz["user_rating_count"] == 812
    assert biz["phone"] == "+91 22 1234" and biz["website"] == "https://bakasur.example"
    assert biz["photos"] == [{"url": f"/v1/tenants/{TID}/photo/0", "attribution": "A"}]


@pytest.mark.parametrize("place_id, expected", [
    ("gp1", "gp1"),                # claimed from Google
    (None, f"tenant:{TID}"),       # manual claim: no Google place id
])
def test_storefront_business_id_matches_its_map_pin(client, place_id, expected):
    """The map page matches a picked pin to its storefront by this id. A
    storefront with no id, or one computed differently from the pin's, leaves
    the picked business showing as a different one from its pin."""
    c, _ = client
    _provision({"place_id": place_id, "name": "Bakasur", "address": "12 MG Rd",
                "lat": 1.0, "lng": 2.0})
    from surface.admin import _load_meta, _save_meta
    from surface.discovery import area
    meta = _load_meta(TID)
    meta["published"] = True
    meta["verification"] = {"status": "verified", "method": "email"}
    _save_meta(TID, meta)

    pins = area(bbox="", vertical="", limit=200)["businesses"]
    pin = next(b for b in pins if b["tenant_id"] == TID)
    biz = c.get(f"/v1/tenants/{TID}/storefront").json()["business"]
    assert biz["id"] == pin["place_id"] == expected


def test_storefront_null_business(client):
    c, _ = client
    _provision(None)
    r = c.get(f"/v1/tenants/{TID}/storefront")
    assert r.status_code == 200
    assert r.json()["business"] is None


def test_storefront_lists_enabled_agents_only(client):
    c, _ = client
    _provision({"place_id": "p1", "name": "Bakasur", "address": "x"})
    # Install two, disable one — only the enabled one shows.
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    c.post(f"/v1/admin/tenants/{TID}/agents/enquiry-generic", headers=AUTH)
    c.patch(f"/v1/admin/tenants/{TID}/agents/enquiry-generic",
            headers=AUTH, json={"enabled": False})

    r = c.get(f"/v1/tenants/{TID}/storefront")
    agents = r.json()["agents"]
    assert len(agents) == 1
    a = agents[0]
    assert set(a) == {"slug", "display_name", "vertical", "allow_guest", "books", "party"}
    assert a["slug"] == "booking-restaurant"
    assert a["books"] is True  # it holds the create_booking tool
    assert a["display_name"] == "Table bookings"
    assert a["vertical"] == "restaurant"
    assert a["allow_guest"] is True  # default — merchant hasn't forbidden guests


def test_storefront_reflects_allow_guest_policy(client):
    c, _ = client
    _provision({"place_id": "p1", "name": "Bakasur", "address": "x"})
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    # Merchant forbids guest checkout on this agent (Google-only).
    c.patch(f"/v1/admin/tenants/{TID}/agents/booking-restaurant",
            headers=AUTH, json={"config": {"allow_guest": False}})

    agents = c.get(f"/v1/tenants/{TID}/storefront").json()["agents"]
    booking = next(a for a in agents if a["slug"] == "booking-restaurant")
    assert booking["allow_guest"] is False


def test_the_page_is_told_how_many_people_a_booking_may_be_for(client):
    """The booking screen offered no choice of people. It needs the range the
    owner set, and nothing at all where times are per stylist."""
    c, _ = client
    _provision({"place_id": "p1", "name": "Bakasur", "address": "x"})
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    c.patch(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH, json={"config": {
        "open_hours": {"mon": [["12:00", "14:00"]]}, "party_min": 2, "party_max": 6}})
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-salon", headers=AUTH)

    agents = {a["slug"]: a for a in c.get(f"/v1/tenants/{TID}/storefront").json()["agents"]}
    assert agents["booking-restaurant"]["party"] == [2, 6]
    assert agents["booking-salon"]["party"] is None


def test_a_sample_shop_says_so(client):
    """A made up shop for trying plnt looked like a real business."""
    from surface.admin import _load_meta, _save_meta

    c, _ = client
    _provision({"place_id": "p1", "name": "Bakasur", "address": "x"})
    assert c.get(f"/v1/tenants/{TID}/storefront").json()["business"]["sample"] is False
    meta = _load_meta(TID)
    _save_meta(TID, {**meta, "sample": True})
    assert c.get(f"/v1/tenants/{TID}/storefront").json()["business"]["sample"] is True
