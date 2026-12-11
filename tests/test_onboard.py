"""Slice-5a onboarding tests — OAuth (mocked exchange), session cookie,
Places-backed search, slug claim, tenant create, first-agent install, /me."""
from __future__ import annotations

from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

EMAIL = "aditi@example.com"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """Isolated PLNT_CLOUD_HOME + a minimal app mounting only the onboard router."""
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "test-session-secret")
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_ID", "cid-123")
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_SECRET", "cs-456")

    from memory import memori_adapter as ma
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    from services import orders_store as os_
    from microagents import loader

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()

    from surface import onboard
    onboard._STATES.clear()
    app = FastAPI()
    app.include_router(onboard.router)
    yield TestClient(app), tmp_path

    onboard._STATES.clear()
    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()


def _login(c, monkeypatch, email: str = EMAIL):
    """Drive start → callback with a mocked Google exchange; cookie lands in the jar."""
    from surface import onboard

    r = c.get("/v1/onboard/google/start", follow_redirects=False)
    assert r.status_code == 302
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    monkeypatch.setattr(onboard, "_exchange_code", lambda code, ru: {"access_token": "at-1"})
    monkeypatch.setattr(onboard, "_fetch_userinfo", lambda tok: {"email": email, "name": "Aditi"})
    r = c.get(f"/v1/onboard/google/callback?code=x&state={state}", follow_redirects=False)
    assert r.status_code == 302
    return r


def _create_tenant(c, slug: str = "bakasur", name: str = "Bakasur Pizza Kitchen"):
    return c.post("/v1/onboard/create", json={
        "slug": slug,
        "place_id": "pid-1",
        "name": name,
        "address": "Baner, Pune",
        "lat": 18.55,
        "lng": 73.78,
    })


# ─────────────────────────────────────────────────────────── oauth


def test_start_redirects_to_google(client):
    c, _ = client
    r = c.get("/v1/onboard/google/start", follow_redirects=False)
    assert r.status_code == 302
    loc = r.headers["location"]
    assert loc.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    q = parse_qs(urlparse(loc).query)
    assert q["client_id"] == ["cid-123"]
    assert q["scope"] == ["openid email profile"]
    assert q["state"][0]
    assert q["redirect_uri"] == ["http://localhost:8080/v1/onboard/google/callback"]


def test_start_503_without_client_id(client, monkeypatch):
    c, _ = client
    monkeypatch.delenv("GOOGLE_OAUTH_CLIENT_ID")
    r = c.get("/v1/onboard/google/start", follow_redirects=False)
    assert r.status_code == 503
    assert r.json() == {"error": "oauth_not_configured"}


def test_the_sign_in_cookie_is_secure_once_the_site_is_https(client, monkeypatch):
    c, _ = client
    monkeypatch.setenv("PLNT_CLOUD_PUBLIC_URL", "https://example.test")
    assert "secure" in _login(c, monkeypatch).headers["set-cookie"].lower()


def test_callback_sets_valid_cookie(client, monkeypatch):
    c, _ = client
    r = _login(c, monkeypatch)
    assert r.headers["location"] == "http://localhost:5173/onboard?step=claim"
    assert "plnt_onboard" in c.cookies
    r = c.get("/v1/onboard/me")
    assert r.status_code == 200
    assert r.json() == {"email": EMAIL, "tenants": [], "operator": False}


def test_callback_bad_state_400(client):
    c, _ = client
    r = c.get("/v1/onboard/google/callback?code=x&state=bogus", follow_redirects=False)
    assert r.status_code == 400


def test_google_next_returns_to_atlas(client, monkeypatch):
    """A customer signing in from /atlas (via ?next=) lands back there, not on
    the merchant onboarding step."""
    c, _ = client
    r = c.get("/v1/onboard/google/start?next=/atlas?tenant=demo", follow_redirects=False)
    assert r.status_code == 302
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    from surface import onboard
    monkeypatch.setattr(onboard, "_exchange_code", lambda code, ru: {"access_token": "at"})
    monkeypatch.setattr(onboard, "_fetch_userinfo", lambda tok: {"email": "cust@x.com"})
    r = c.get(f"/v1/onboard/google/callback?code=x&state={state}", follow_redirects=False)
    assert r.status_code == 302
    assert r.headers["location"] == "http://localhost:5173/atlas?tenant=demo"


def test_google_next_rejects_offsite_redirect(client, monkeypatch):
    """Only same-origin relative paths are honoured — no open redirect."""
    c, _ = client
    r = c.get("/v1/onboard/google/start?next=https://evil.example/x", follow_redirects=False)
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    from surface import onboard
    monkeypatch.setattr(onboard, "_exchange_code", lambda code, ru: {"access_token": "at"})
    monkeypatch.setattr(onboard, "_fetch_userinfo", lambda tok: {"email": "cust@x.com"})
    r = c.get(f"/v1/onboard/google/callback?code=x&state={state}", follow_redirects=False)
    # Falls back to the default onboarding destination, never the evil host.
    assert r.headers["location"] == "http://localhost:5173/onboard?step=claim"


def test_logout_clears_session(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    assert c.get("/v1/onboard/me").status_code == 200  # signed in
    r = c.post("/v1/onboard/logout")
    assert r.status_code == 200 and r.json() == {"ok": True}
    c.cookies.clear()  # browser drops the deleted cookie
    assert c.get("/v1/onboard/me").status_code == 401  # signed out


def test_session_required(client):
    c, _ = client
    for method, path in (
        ("get", "/v1/onboard/search?q=x"),
        ("get", "/v1/onboard/me"),
    ):
        assert getattr(c, method)(path).status_code == 401
    assert c.post("/v1/onboard/claim", json={"place_id": "p", "name": "n"}).status_code == 401


def test_tampered_cookie_rejected(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    c.cookies.set("plnt_onboard", "evil@example.com|9999999999|deadbeef")
    assert c.get("/v1/onboard/me").status_code == 401


# ─────────────────────────────────────────────────────────── search


def test_search_returns_shaped_candidates(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)

    from services.places import PlaceResult
    fake = [
        PlaceResult(
            place_id="pid-1", name="Bakasur Pizza Kitchen", address="Baner, Pune",
            latitude=18.55, longitude=73.78,
            types=["point_of_interest", "restaurant", "establishment"],
        ),
        PlaceResult(
            place_id="pid-2", name="Bakasur Cafe", address="Aundh, Pune",
            latitude=18.56, longitude=73.80, types=[],
        ),
    ]
    monkeypatch.setattr("services.places.search", lambda q, *, max_results=5: fake)

    r = c.get("/v1/onboard/search?q=bakasur")
    assert r.status_code == 200
    cands = r.json()["candidates"]
    assert len(cands) == 2
    assert cands[0] == {
        "place_id": "pid-1", "name": "Bakasur Pizza Kitchen", "address": "Baner, Pune",
        "lat": 18.55, "lng": 73.78, "category": "restaurant",
    }
    assert set(cands[1]) == {"place_id", "name", "address", "lat", "lng", "category"}


# ─────────────────────────────────────────────────────────── claim


def test_claim_generates_slug(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    r = c.post("/v1/onboard/claim", json={
        "place_id": "pid-1", "name": "Bakasur Pizza Kitchen!", "address": "Pune",
    })
    assert r.status_code == 200
    assert r.json() == {"slug": "bakasur-pizza-kitchen", "available": True}


def test_claim_dedupes_taken_slug(client, monkeypatch):
    c, tmp_path = client
    _login(c, monkeypatch)
    (tmp_path / "tenants" / "bakasur-pizza-kitchen").mkdir(parents=True)
    r = c.post("/v1/onboard/claim", json={
        "place_id": "pid-1", "name": "Bakasur Pizza Kitchen", "address": "Pune",
    })
    assert r.json() == {"slug": "bakasur-pizza-kitchen-2", "available": True}


def test_claim_rejects_reserved_suggestion(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    r = c.post("/v1/onboard/claim", json={
        "place_id": "pid-1", "name": "Admin Cafe", "suggested_slug": "admin",
    })
    assert r.status_code == 400


def test_claim_derived_reserved_gets_suffix(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    r = c.post("/v1/onboard/claim", json={"place_id": "pid-1", "name": "Demo"})
    assert r.json() == {"slug": "demo-2", "available": True}


# ─────────────────────────────────────────────────────────── create


def test_create_writes_owner_and_business(client, monkeypatch):
    import json

    c, tmp_path = client
    _login(c, monkeypatch)
    r = _create_tenant(c)
    assert r.status_code == 201
    body = r.json()
    assert body["tenant_id"] == "bakasur"
    assert body["api_key"]

    meta = json.loads((tmp_path / "tenants" / "bakasur" / "tenant.json").read_text())
    assert meta["owner_email"] == EMAIL
    assert meta["business"] == {
        "place_id": "pid-1", "name": "Bakasur Pizza Kitchen",
        "address": "Baner, Pune", "lat": 18.55, "lng": 73.78,
        "tz": "Asia/Kolkata",
    }
    assert meta["api_key_hash"] and "api_key" not in meta


def test_a_claim_keeps_the_zone_of_the_browser_that_made_it(client, monkeypatch):
    import json

    c, tmp_path = client
    _login(c, monkeypatch)

    def zone_after(slug: str, tz) -> str:
        r = c.post("/v1/onboard/create", json={
            "slug": slug, "place_id": f"pid-{slug}", "name": "Cafe", "address": "Somewhere", "tz": tz})
        assert r.status_code == 201, r.text
        return json.loads((tmp_path / "tenants" / slug / "tenant.json").read_text())["business"]["tz"]

    assert zone_after("cafe-dubai", "Asia/Dubai") == "Asia/Dubai"
    # A browser can send anything; a zone nobody knows is not kept.
    assert zone_after("cafe-mars", "Mars/Olympus") == "Asia/Kolkata"
    assert zone_after("cafe-none", None) == "Asia/Kolkata"


def test_create_seeds_rich_profile_from_place_details(client, monkeypatch):
    """When Place Details is available, the claim seeds a rich business block
    (phone/website/hours/category/summary); caller-supplied name/address win."""
    import json
    from surface import onboard

    c, tmp_path = client
    _login(c, monkeypatch)
    monkeypatch.setattr(onboard, "_details_seed", lambda pid: {
        "place_id": pid, "name": "Google Name", "address": "Google Addr",
        "lat": 18.55, "lng": 73.78, "category": "Pizza restaurant",
        "phone": "+91 20 5555", "website": "https://bakasur.example",
        "price_level": "PRICE_LEVEL_MODERATE", "summary": "Wood-fired since '98.",
        "hours": {"weekday_descriptions": ["Mon: 11–11"], "periods": [], "open_now": True},
    })
    r = _create_tenant(c)  # supplies its own name/address/lat/lng
    assert r.status_code == 201
    biz = json.loads((tmp_path / "tenants" / "bakasur" / "tenant.json").read_text())["business"]
    # Caller-supplied values win over the Google seed.
    assert biz["name"] == "Bakasur Pizza Kitchen"
    assert biz["address"] == "Baner, Pune"
    # Rich fields flow from the seed.
    assert biz["phone"] == "+91 20 5555"
    assert biz["website"] == "https://bakasur.example"
    assert biz["category"] == "Pizza restaurant"
    assert biz["summary"] == "Wood-fired since '98."
    assert biz["hours"]["open_now"] is True


def test_create_geocodes_when_coords_null(client, monkeypatch):
    import json
    from surface import onboard

    c, tmp_path = client
    _login(c, monkeypatch)
    monkeypatch.setattr(onboard, "_geocode", lambda address: (19.07, 72.87))
    r = c.post("/v1/onboard/create", json={
        "slug": "geo", "place_id": "manual:1", "name": "Geo Cafe",
        "address": "Bandra, Mumbai",
    })
    assert r.status_code == 201
    meta = json.loads((tmp_path / "tenants" / "geo" / "tenant.json").read_text())
    assert meta["business"]["lat"] == 19.07
    assert meta["business"]["lng"] == 72.87


def test_create_leaves_null_on_geocode_failure(client, monkeypatch):
    import json

    import httpx
    from surface import onboard

    c, tmp_path = client
    _login(c, monkeypatch)

    def _boom(address):
        raise httpx.HTTPStatusError("403", request=None, response=None)

    monkeypatch.setattr(onboard, "_geocode", _boom)
    r = c.post("/v1/onboard/create", json={
        "slug": "nogeo", "place_id": "manual:1", "name": "No Geo",
        "address": "Nowhere",
    })
    assert r.status_code == 201
    meta = json.loads((tmp_path / "tenants" / "nogeo" / "tenant.json").read_text())
    assert meta["business"]["lat"] is None
    assert meta["business"]["lng"] is None


def test_create_skips_geocode_when_coords_present(client, monkeypatch):
    import json
    from surface import onboard

    c, tmp_path = client
    _login(c, monkeypatch)

    def _fail(address):  # must never be called
        raise AssertionError("geocode should not run when coords are provided")

    monkeypatch.setattr(onboard, "_geocode", _fail)
    _create_tenant(c)  # supplies lat/lng
    meta = json.loads((tmp_path / "tenants" / "bakasur" / "tenant.json").read_text())
    assert meta["business"]["lat"] == 18.55


def test_save_location_updates_business(client, monkeypatch):
    import json

    c, tmp_path = client
    _login(c, monkeypatch)
    _create_tenant(c, slug="pinme", name="Pin Me")
    r = c.post("/v1/onboard/location", json={
        "tenant_id": "pinme", "lat": 12.34, "lng": 56.78,
    })
    assert r.status_code == 200
    assert r.json()["lat"] == 12.34 and r.json()["lng"] == 56.78
    meta = json.loads((tmp_path / "tenants" / "pinme" / "tenant.json").read_text())
    assert meta["business"]["lat"] == 12.34


def test_geocode_parses_google_response(client, monkeypatch):
    """_geocode via a monkeypatched httpx client returns parsed coords."""
    from surface import onboard

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"results": [{"geometry": {"location": {"lat": 40.7, "lng": -74.0}}}]}

    class _Client:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def get(self, url, params=None):
            return _Resp()

    monkeypatch.setenv("PLNT_CLOUD_PLACES_KEY", "k")
    monkeypatch.setattr(onboard.httpx, "Client", _Client)
    assert onboard._geocode("Times Square, NYC") == (40.7, -74.0)


def test_geocode_no_key_returns_none(client, monkeypatch):
    from surface import onboard

    monkeypatch.delenv("PLNT_CLOUD_PLACES_KEY", raising=False)
    monkeypatch.delenv("PLNT_CLOUD_API_KEY", raising=False)
    assert onboard._geocode("anywhere") is None


def test_save_location_foreign_tenant_403(client, monkeypatch):
    import json

    c, tmp_path = client
    _login(c, monkeypatch)
    other = tmp_path / "tenants" / "not-mine"
    other.mkdir(parents=True)
    (other / "tenant.json").write_text(json.dumps({
        "tenant_id": "not-mine", "owner_email": "someone@else.com",
    }))
    r = c.post("/v1/onboard/location", json={
        "tenant_id": "not-mine", "lat": 1.0, "lng": 2.0,
    })
    assert r.status_code == 403


def test_create_rejects_invalid_reserved_duplicate(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    assert _create_tenant(c, slug="Bad Slug!").status_code == 422
    assert _create_tenant(c, slug="ab").status_code == 422
    assert _create_tenant(c, slug="admin").status_code == 400
    assert _create_tenant(c).status_code == 201
    assert _create_tenant(c).status_code == 409


# ─────────────────────────────────────────────────────────── install


def test_install_as_owner(client, monkeypatch):
    c, tmp_path = client
    _login(c, monkeypatch)
    _create_tenant(c)
    r = c.post("/v1/onboard/install", json={"tenant_id": "bakasur"})
    assert r.status_code == 201
    body = r.json()
    assert body["slug"] == "booking-restaurant"
    bundle = tmp_path / "tenants" / "bakasur" / "agents" / f"booking-restaurant@{body['version']}"
    assert (bundle / "skill.toml").exists()


def test_install_foreign_tenant_403(client, monkeypatch):
    import json

    c, tmp_path = client
    _login(c, monkeypatch)
    other = tmp_path / "tenants" / "not-mine"
    other.mkdir(parents=True)
    (other / "tenant.json").write_text(json.dumps({
        "tenant_id": "not-mine", "owner_email": "someone@else.com",
    }))
    r = c.post("/v1/onboard/install", json={"tenant_id": "not-mine"})
    assert r.status_code == 403
    assert c.post("/v1/onboard/install", json={"tenant_id": "ghost"}).status_code == 404


# ─────────────────────────────────────────────────────────── me


def test_me_lists_owned_tenants(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    _create_tenant(c)
    _create_tenant(c, slug="bakasur-two", name="Bakasur Two")
    r = c.get("/v1/onboard/me")
    assert r.json() == {"email": EMAIL, "tenants": [
        {"tenant_id": "bakasur", "business_name": "Bakasur Pizza Kitchen"},
        {"tenant_id": "bakasur-two", "business_name": "Bakasur Two"},
    ], "operator": False}


# ─────────────────────────────────────────────── ownership verification


def _start_verify(c, tid="bakasur", contact="owner@bakasur.com"):
    return c.post(f"/v1/onboard/tenants/{tid}/verify/start",
                  json={"contact_email": contact})


def test_verify_otp_happy_path(client, monkeypatch):
    c, _ = client
    monkeypatch.setenv("PLNT_CLOUD_DEV_OTP", "1")  # no Resend key in tests → echo code
    _login(c, monkeypatch)
    _create_tenant(c)

    r = _start_verify(c)
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "pending" and body["contact"] == "owner@bakasur.com"
    code = body["dev_code"]  # exposed only because PLNT_CLOUD_DEV_OTP=1

    r = c.post("/v1/onboard/tenants/bakasur/verify/confirm", json={"code": code})
    # The code confirms the address. It does not make the business theirs.
    assert r.status_code == 200 and r.json()["status"] == "review"

    # Starting again sends nothing while the claim is being checked.
    r = _start_verify(c)
    assert r.json()["status"] == "review" and r.json()["sent"] is False


def test_verify_wrong_code_rejected(client, monkeypatch):
    c, _ = client
    monkeypatch.setenv("PLNT_CLOUD_DEV_OTP", "1")
    _login(c, monkeypatch)
    _create_tenant(c)
    code = _start_verify(c).json()["dev_code"]
    wrong = "000000" if code != "000000" else "111111"
    r = c.post("/v1/onboard/tenants/bakasur/verify/confirm", json={"code": wrong})
    assert r.status_code == 400
    # The real code still works after a wrong attempt.
    r = c.post("/v1/onboard/tenants/bakasur/verify/confirm", json={"code": code})
    assert r.status_code == 200 and r.json()["status"] == "review"


def test_verify_confirm_without_start_409(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    _create_tenant(c)
    r = c.post("/v1/onboard/tenants/bakasur/verify/confirm", json={"code": "123456"})
    assert r.status_code == 409


def test_verify_rejects_bad_email(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    _create_tenant(c)
    r = _start_verify(c, contact="not-an-email")
    assert r.status_code == 422


def test_verify_requires_ownership(client, monkeypatch):
    c, _ = client
    _login(c, monkeypatch)
    _create_tenant(c)
    # Sign in as a different Google account, then try to verify someone else's tenant.
    _login(c, monkeypatch, email="intruder@evil.com")
    r = _start_verify(c)
    assert r.status_code == 403
