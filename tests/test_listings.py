"""Listings: real places from Google Maps that nobody has claimed yet. They are
on the map, their pages open to anyone, and they never pass for a business that
has joined."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.delenv("PLNT_CLOUD_PLACES_KEY", raising=False)
    monkeypatch.delenv("PLNT_CLOUD_API_KEY", raising=False)
    from microagents import loader
    from tenancy import factory as tf
    for m in (tf, loader):
        m.clear_cache()
    yield tmp_path
    for m in (tf, loader):
        m.clear_cache()


def _tenant(tid: str, place: str, **meta) -> None:
    from surface.admin import provision_tenant_record
    provision_tenant_record(tid, display_name=tid, extra={
        "business": {"name": tid, "place_id": place, "lat": 18.92, "lng": 72.83, "category": "restaurant"},
        **meta,
    })


def _client() -> TestClient:
    from surface.discovery import router as discovery
    from surface.storefront import router as storefront
    app = FastAPI()
    app.include_router(discovery)
    app.include_router(storefront)
    return TestClient(app)


def _pins(c: TestClient) -> dict[str, bool]:
    return {b["tenant_id"]: b["listing"] for b in c.get("/v1/places/area").json()["businesses"]}


def test_a_listing_is_on_the_map_and_its_page_opens_with_no_booking(home):
    """The phone started with an empty map. Real places from Google are listed,
    and nobody can book, chat or be told it is verified in their name."""
    _tenant("leopold", "ChIJ-leopold", published=True, listing=True)
    _tenant("draft-cafe", "ChIJ-draft", published=True)
    c = _client()
    assert _pins(c) == {"leopold": True}

    page = c.get("/v1/tenants/leopold/storefront")
    assert page.status_code == 200
    body = page.json()
    assert body["business"]["listing"] is True
    assert body["business"]["verified"] is False
    assert body["agents"] == []
    # No times are offered for it, so no booking can be made from its page.
    assert c.get("/v1/tenants/leopold/slots", params={"date": "2099-01-05"}).status_code == 404
    # A business that has joined is not marked as a listing.
    _tenant("joined", "ChIJ-joined", published=True, verification={"status": "verified"})
    assert c.get("/v1/tenants/joined/storefront").json()["business"]["listing"] is False


def test_a_listing_gives_way_to_its_owner_once_they_go_live(home):
    _tenant("leopold", "ChIJ-leopold", published=True, listing=True)
    _tenant("leopold-cafe", "ChIJ-leopold", published=False, verification={"status": "verified"})
    c = _client()
    # Approved, not live yet: the place stays on the map as the listing.
    assert _pins(c) == {"leopold": True}

    from surface.admin import _load_meta, _save_meta
    meta = _load_meta("leopold-cafe")
    meta["published"] = True
    _save_meta("leopold-cafe", meta)
    # Live: the owner's own pin, and no listing beside it.
    assert _pins(c) == {"leopold-cafe": False}


def test_a_listing_is_kept_out_of_search(home, monkeypatch):
    from surface.web_shell import head_for

    monkeypatch.setenv("CORS_ORIGINS", "https://example.test")
    _tenant("leopold", "ChIJ-leopold", published=True, listing=True)
    assert head_for("leopold") == '<meta name="robots" content="noindex">'
