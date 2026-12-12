"""Listings: real places from Google Maps that nobody has claimed yet. They are
on the map, their pages open to anyone, and they never pass for a business that
has joined. And the phone's starting businesses (.homedroid/seed.py)."""
from __future__ import annotations

import importlib.util
import json
import pathlib

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = pathlib.Path(__file__).resolve().parent.parent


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


# ─────────────────────────────────────────────── the phone's starting businesses


def _seed():
    spec = importlib.util.spec_from_file_location("homedroid_seed", ROOT / ".homedroid" / "seed.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_the_showcase_belongs_to_the_first_operator_and_keeps_their_changes(home, monkeypatch):
    from microagents.loader import installed_enabled_slugs
    from surface.admin import _load_meta, _save_meta

    seed = _seed()
    monkeypatch.delenv("PLNT_CLOUD_OPERATORS", raising=False)
    seed.showcase()
    assert _load_meta("sanjeevani") is None          # nobody to give it to

    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", " Boss@Example.com , second@example.com")
    seed.showcase()
    meta = _load_meta("sanjeevani")
    shown = json.loads((ROOT / ".homedroid" / "showcase.json").read_text())
    assert meta["owner_email"] == "boss@example.com"
    assert meta["verification"]["status"] == "verified" and meta["published"] is False
    assert meta["page"] == shown["page"] and meta["faqs"] == shown["faqs"]
    assert meta["business"]["phone"] == "+91 20 2543 1234"
    assert sorted(installed_enabled_slugs("sanjeevani")) == ["enquiry-generic", "intake-clinic"]

    # What the owner changes on the phone is not put back at the next start:
    # their details, and an agent they removed.
    from surface.admin_v2 import uninstall_agent

    meta["business"]["name"] = "Sanjeevani, Kothrud"
    _save_meta("sanjeevani", meta)
    uninstall_agent("sanjeevani", "enquiry-generic")
    seed.showcase()
    assert _load_meta("sanjeevani")["business"]["name"] == "Sanjeevani, Kothrud"
    assert installed_enabled_slugs("sanjeevani") == ["intake-clinic"]


def test_real_places_are_listed_and_one_google_does_not_find_is_left_out(home, monkeypatch):
    import scripts.demo_seed as demo
    from microagents.loader import installed_enabled_slugs
    from services import places
    from surface.admin import _load_meta

    seed = _seed()
    looked_up: list[str] = []
    monkeypatch.setattr(demo, "_resolve_business", lambda d: looked_up.append(d["tid"]))
    seed.listings()
    # No Places key: nothing is looked up, and nothing is listed.
    assert looked_up == [] and all(_load_meta(d["tid"]) is None for d in demo.DEMOS)

    def resolve(d):
        if d["tid"] == "demo-trishna":
            return {"place_id": "demo:demo-trishna", "name": "Trishna", "address": "", "lat": 0, "lng": 0, "category": "restaurant"}
        return {"place_id": f"ChIJ-{d['tid']}", "name": d["fallback"]["name"], "address": d["fallback"]["address"],
                "lat": d["fallback"]["lat"], "lng": d["fallback"]["lng"], "category": d["category"]}

    monkeypatch.setattr(places, "is_enabled", lambda: True)
    monkeypatch.setattr(demo, "_resolve_business", resolve)
    seed.listings()
    listed = {d["tid"]: _load_meta(d["tid"]) for d in demo.DEMOS}
    assert listed.pop("demo-trishna") is None
    for tid, meta in listed.items():
        assert meta["listing"] is True and meta["published"] is True, tid
        assert "verification" not in meta and not meta.get("owner_email"), tid
        assert installed_enabled_slugs(tid) == [], tid
    assert _pins(_client()) == {tid: True for tid in listed}
