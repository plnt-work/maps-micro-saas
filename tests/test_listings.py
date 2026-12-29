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
    assert meta["verification"]["status"] == "verified"
    assert meta["published"] is True and meta["sample"] is True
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


def test_a_phone_seeded_before_the_samples_has_its_showcase_marked_once(home, monkeypatch):
    """The phone's Sanjeevani was added as a draft. It is marked as a sample
    and put on the map once; an owner who takes it off the map later keeps it off."""
    from surface.admin import _load_meta, _save_meta

    seed = _seed()
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com")
    seed.showcase()
    meta = _load_meta("sanjeevani")
    _save_meta("sanjeevani", {k: v for k, v in meta.items() if k != "sample"} | {"published": False})
    seed.showcase()
    assert _load_meta("sanjeevani")["sample"] is True and _load_meta("sanjeevani")["published"] is True

    _save_meta("sanjeevani", {**_load_meta("sanjeevani"), "published": False})
    seed.showcase()
    assert _load_meta("sanjeevani")["published"] is False


def test_the_samples_are_on_the_map_take_bookings_and_say_they_are_samples(home, monkeypatch):
    """Every pin on the phone was a real place with a claim box, so nobody
    shown plnt could book anything. The samples are made up, marked, and
    bookable, and they belong to the operator who shows them."""
    from microagents.loader import installed_enabled_slugs
    from surface.admin import _load_meta, _save_meta
    from tenancy import page
    from workflows.activities import booking_slugs, day_slots

    seed = _seed()
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com")
    seed.samples()
    data = {d["tenant_id"]: d for d in json.loads((ROOT / ".homedroid" / "samples.json").read_text())}
    assert sorted(data) == ["hasya-dental", "saaj-salon", "thali-ghar"]
    c = _client()
    assert {tid: listing for tid, listing in _pins(c).items() if tid in data} == {tid: False for tid in data}
    monday, tuesday = "2099-01-05", "2099-01-06"
    for tid, d in data.items():
        meta = _load_meta(tid)
        assert meta["owner_email"] == "boss@example.com" and meta["sample"] is True, tid
        assert meta["verification"]["status"] == "verified" and meta["published"] is True, tid
        assert sorted(installed_enabled_slugs(tid)) == sorted(d["agents"]), tid
        assert c.get(f"/v1/tenants/{tid}/storefront").json()["business"]["sample"] is True, tid
        # The page is one its owner could have saved: every section passes the editor's checks.
        for s in page.view(meta)["sections"]:
            page._clean_fields(s["data"], page.SECTION_TYPES[s["type"]]["fields"], s["title"])
        # Times to book inside the week the sample shows.
        slug = booking_slugs(tid)[0]
        day = tuesday if tid == "saaj-salon" else monday
        first = min(day_slots(tid, slug, day)["left"])[11:16]
        assert first == min(w[0][0] for w in d["week"].values()), tid
    assert day_slots("saaj-salon", "booking-salon", monday)["left"] == {}    # closed on Mondays
    assert page.service_fee(_load_meta("hasya-dental"), "Cleaning") == 200

    # A second start leaves what the owner changed.
    meta = _load_meta("thali-ghar")
    _save_meta("thali-ghar", {**meta, "published": False})
    seed.samples()
    assert _load_meta("thali-ghar")["published"] is False


def test_every_operator_can_run_every_sample_and_no_real_business(home, monkeypatch):
    """Two of us show plnt to businesses, each signed in as themselves, so a
    booking made on a sample must show in the dashboard of either."""
    from surface.admin import _load_meta
    from surface.auth_deps import manages

    seed = _seed()
    _tenant("real-cafe", "pid-cafe", owner_email="owner@cafe.example", published=True,
            verification={"status": "verified"})
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com, partner@example.com")
    seed.showcase()
    seed.samples()
    seed.share()
    made = ["sanjeevani", "hasya-dental", "saaj-salon", "thali-ghar"]
    for tid in made:
        meta = _load_meta(tid)
        assert meta["owner_email"] == "boss@example.com", tid
        assert manages(meta, "boss@example.com") and manages(meta, "partner@example.com"), tid

    # Someone added to the operators later gets them at the next start.
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com,partner@example.com,third@example.com")
    seed.share()
    seed.share()
    for tid in made:
        assert _load_meta(tid)["staff_emails"] == ["partner@example.com", "third@example.com"], tid
    assert not manages(_load_meta("real-cafe"), "partner@example.com")


def test_a_demo_is_the_real_business_on_google_under_the_page_we_wrote(home, monkeypatch):
    """We show a real business plnt with a sample of its own page: its photos,
    rating and hours from Google, and our page over them. Nothing is made up
    when Google cannot be asked, and once the business has joined itself the
    sample is not made again."""
    import shutil

    from services import places
    from surface.admin import _load_meta, provision_tenant_record
    from tenancy import page
    from workflows.activities import day_slots

    seed = _seed()
    demo = json.loads((ROOT / ".homedroid" / "demos.json").read_text())[0]
    tid, pid = demo["tenant_id"], demo["place_id"]
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com")
    seed.samples()
    assert _load_meta(tid) is None                    # no Places key

    # Monday to Saturday 10:00 to 20:30, Sunday 10:00 to 13:00, as on its listing.
    week = [{"open": {"day": d, "hour": 10, "minute": 0},
             "close": {"day": d, "hour": 13 if d == 0 else 20, "minute": 0 if d == 0 else 30}} for d in range(7)]
    google = places.PlaceDetails(
        place_id=pid, name="Reva Ayurved,Panchkarma Clinic, keshayueved",
        address="Ganesh Colony, Jalgaon, Maharashtra 425001, India", latitude=21.010534, longitude=75.550094,
        types=["medical_clinic"], category="Health", phone="+91 96897 40360", website="", price_level="",
        summary="", hours={"weekday_descriptions": [], "periods": week},
        rating=4.9, user_rating_count=51, photos=[])
    monkeypatch.setattr(places, "details", lambda p: google if p == pid else None)
    seed.samples()
    meta = _load_meta(tid)
    biz = meta["business"]
    assert (biz["place_id"], biz["address"], biz["phone"]) == (pid, google.address, google.phone)
    assert (biz["lat"], biz["lng"]) == (google.latitude, google.longitude)
    assert (biz["name"], biz["category"]) == (demo["business"]["name"], demo["business"]["category"])
    assert meta["sample"] is True and meta["published"] is True
    assert meta["verification"]["status"] == "verified" and meta["owner_email"] == "boss@example.com"
    assert _pins(_client()).get(tid) is False         # on the map, bookable, not a listing
    monday, sunday = "2099-01-05", "2099-01-04"
    assert [min(day_slots(tid, "intake-clinic", d)["left"])[11:16] for d in (monday, sunday)] == ["10:00", "10:00"]
    assert max(day_slots(tid, "intake-clinic", sunday)["left"])[11:16] == "12:30"
    # The page is one its owner could have saved.
    for s in page.view(meta)["sections"]:
        page._clean_fields(s["data"], page.SECTION_TYPES[s["type"]]["fields"], s["title"])
    page.apply_ops(meta, [{"op": "set_sign", **demo["page"]["sign"]},
                          {"op": "set_actions", "actions": demo["page"]["actions"]}], meta["page"]["version"])

    # The business joins and is approved, and the operator deletes the sample.
    provision_tenant_record("reva-own", display_name="Reva", extra={
        "business": {"name": "Reva", "place_id": pid, "lat": 21.01, "lng": 75.55},
        "owner_email": "doctor@example.com", "verification": {"status": "verified"}})
    shutil.rmtree(home / "tenants" / tid)
    seed.samples()
    assert _load_meta(tid) is None
