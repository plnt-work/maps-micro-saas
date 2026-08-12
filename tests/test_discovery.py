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
    from tenancy import factory as tf
    tf.clear_cache()
    from surface.discovery import router
    app = FastAPI()
    app.include_router(router)
    yield TestClient(app)
    tf.clear_cache()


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
