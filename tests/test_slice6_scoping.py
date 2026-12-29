"""Slice-6 tenant-scoping tests — `require_tenant_access` grants merchants
(via the `plnt_onboard` cookie) access to their own tenant's admin_v2 +
docs endpoints; admin bearer keeps working everywhere; foreigners get 403."""
from __future__ import annotations

import json
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token"
AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
EMAIL = "aditi@example.com"
TID = "bakasur"


def _clear_caches() -> None:
    from memory import memori_adapter as ma
    from microagents import loader
    from services import orders_store as os_
    from tenancy import factory as tf
    from workflows import bookings_store as bs

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()


@pytest.fixture()
def env(tmp_path, monkeypatch):
    """Isolated home + app mounting onboard, admin_v2, marketplace, docs."""
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", ADMIN_TOKEN)
    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "test-session-secret")
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_ID", "cid-123")
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_SECRET", "cs-456")
    _clear_caches()

    from surface import onboard
    from surface.admin_v2 import marketplace_router, router as admin_v2_router
    from surface.docs_upload import router as docs_router

    onboard._STATES.clear()
    app = FastAPI()
    app.include_router(onboard.router)
    app.include_router(admin_v2_router)
    app.include_router(marketplace_router)
    app.include_router(docs_router)
    yield app, tmp_path

    onboard._STATES.clear()
    _clear_caches()


def _login(c: TestClient, monkeypatch, email: str = EMAIL) -> None:
    from surface import onboard

    r = c.get("/v1/onboard/google/start", follow_redirects=False)
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    monkeypatch.setattr(onboard, "_exchange_code", lambda code, ru: {"access_token": "at-1"})
    monkeypatch.setattr(onboard, "_fetch_userinfo", lambda tok: {"email": email, "name": "A"})
    r = c.get(f"/v1/onboard/google/callback?code=x&state={state}", follow_redirects=False)
    assert r.status_code == 302 and "plnt_onboard" in c.cookies


def _create_tenant(c: TestClient, slug: str = TID) -> None:
    r = c.post("/v1/onboard/create", json={
        "slug": slug, "place_id": "pid-1", "name": "Bakasur Pizza Kitchen",
        "address": "Baner, Pune",
    })
    assert r.status_code == 201


def _seed_foreign(tmp_path) -> None:
    other = tmp_path / "tenants" / "not-mine"
    other.mkdir(parents=True)
    (other / "tenant.json").write_text(json.dumps({
        "tenant_id": "not-mine", "owner_email": "someone@else.com",
    }))


@pytest.fixture()
def merchant(env, monkeypatch):
    """Signed-in owner of TID + a foreign tenant on disk."""
    app, tmp_path = env
    c = TestClient(app)
    _login(c, monkeypatch)
    _create_tenant(c)
    _seed_foreign(tmp_path)
    return c, app, tmp_path


# ─────────────────────────────────────────────────────────── merchant cookie


def test_merchant_cookie_own_tenant_ok(merchant):
    c, _, _ = merchant
    for path in (
        f"/v1/admin/tenants/{TID}/bookings",
        f"/v1/admin/tenants/{TID}/sessions",
        f"/v1/admin/tenants/{TID}/sessions/s1/transcript",
        f"/v1/admin/tenants/{TID}/users",
        f"/v1/admin/tenants/{TID}/agents",
        f"/v1/admin/tenants/{TID}/notifications",
        f"/v1/admin/tenants/{TID}/docs",
    ):
        assert c.get(path).status_code == 200, path


def test_merchant_agent_lifecycle_via_cookie(merchant):
    c, _, _ = merchant
    r = c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant")
    assert r.status_code == 201
    r = c.patch(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", json={"enabled": False})
    assert r.status_code == 200 and r.json()["enabled"] is False
    r = c.delete(f"/v1/admin/tenants/{TID}/agents/booking-restaurant")
    assert r.status_code == 204


def test_merchant_docs_upload_via_cookie(merchant):
    c, _, _ = merchant
    r = c.post(
        f"/v1/admin/tenants/{TID}/docs",
        files={"file": ("menu.txt", b"Margherita, pepperoni, quattro formaggi.", "text/plain")},
    )
    assert r.status_code == 201
    body = r.json()
    assert body["name"] == "menu.txt" and body["chunks"] >= 1


def test_merchant_marketplace_via_cookie(merchant):
    c, _, _ = merchant
    r = c.get("/v1/marketplace/agents")
    assert r.status_code == 200
    assert any(a["slug"] == "booking-restaurant" for a in r.json()["agents"])


def test_merchant_foreign_tenant_403(merchant):
    c, _, _ = merchant
    assert c.get("/v1/admin/tenants/not-mine/bookings").status_code == 403
    assert c.post(
        "/v1/admin/tenants/not-mine/docs",
        files={"file": ("menu.txt", b"x", "text/plain")},
    ).status_code == 403
    assert c.post("/v1/admin/tenants/not-mine/agents/booking-restaurant").status_code == 403


def test_merchant_missing_tenant_404(merchant):
    c, _, _ = merchant
    assert c.get("/v1/admin/tenants/ghost/bookings").status_code == 404


# ─────────────────────────────────────────────────────────── no auth / bad auth


def test_no_auth_401(merchant):
    _, app, _ = merchant
    bare = TestClient(app)
    assert bare.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 401
    assert bare.get("/v1/marketplace/agents").status_code == 401
    assert bare.post(
        f"/v1/admin/tenants/{TID}/docs",
        files={"file": ("menu.txt", b"x", "text/plain")},
    ).status_code == 401


def test_tampered_cookie_401(merchant):
    _, app, _ = merchant
    bare = TestClient(app)
    bare.cookies.set("plnt_onboard", "evil@else.com|9999999999|deadbeef")
    assert bare.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 401


def test_bad_bearer_401_even_with_cookie(merchant):
    c, _, _ = merchant
    r = c.get(f"/v1/admin/tenants/{TID}/bookings", headers={"Authorization": "Bearer nope"})
    assert r.status_code == 401


# ─────────────────────────────────────────────────────────── admin bearer


def test_admin_token_works_everywhere(merchant):
    _, app, _ = merchant
    bare = TestClient(app)
    for path in (
        f"/v1/admin/tenants/{TID}/bookings",
        "/v1/admin/tenants/not-mine/bookings",
        f"/v1/admin/tenants/{TID}/agents",
        "/v1/marketplace/agents",
        f"/v1/admin/tenants/{TID}/docs",
    ):
        assert bare.get(path, headers=AUTH).status_code == 200, path
    r = bare.post(
        f"/v1/admin/tenants/{TID}/docs",
        files={"file": ("menu.txt", b"Vegan cheese on selected pies.", "text/plain")},
        headers=AUTH,
    )
    assert r.status_code == 201


def test_a_server_with_no_admin_token_admits_nobody(merchant, monkeypatch):
    """A token that was never set must not mean every business is public."""
    _, app, _ = merchant
    monkeypatch.delenv("PLNT_CLOUD_ADMIN_TOKEN")
    bare = TestClient(app)
    for path in (
        f"/v1/admin/tenants/{TID}/bookings",
        f"/v1/admin/tenants/{TID}/users",
        "/v1/marketplace/agents",
    ):
        assert bare.get(path).status_code == 401, path
    # An empty bearer is not the (unset) token either.
    assert bare.get(
        f"/v1/admin/tenants/{TID}/bookings", headers={"Authorization": "Bearer "},
    ).status_code == 401

    # A developer's own machine opens it by name.
    monkeypatch.setenv("PLNT_CLOUD_DEV_OPEN", "1")
    assert bare.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 200
    assert bare.get("/v1/marketplace/agents").status_code == 200


def test_an_operator_sees_every_business_and_a_merchant_only_their_own(env, monkeypatch):
    from surface.admin import router as admin_router

    app, tmp_path = env
    app.include_router(admin_router)
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com, second@example.com")

    owner = TestClient(app)
    _login(owner, monkeypatch)
    _create_tenant(owner)
    _seed_foreign(tmp_path)
    assert owner.get("/v1/onboard/me").json()["operator"] is False
    # Owning one business is not running the service.
    assert owner.get("/v1/admin/tenants").status_code == 401
    assert owner.get("/v1/admin/tenants/not-mine/bookings").status_code == 403

    boss = TestClient(app)
    _login(boss, monkeypatch, email="boss@example.com")
    assert boss.get("/v1/onboard/me").json()["operator"] is True
    assert {t["tenant_id"] for t in boss.get("/v1/admin/tenants").json()} == {TID, "not-mine"}
    assert boss.get("/v1/admin/tenants/not-mine/bookings").status_code == 200
    assert boss.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 200


# ─────────────────────────────────────────────────────────── claims


@pytest.fixture()
def claims(env, monkeypatch):
    """The whole app a claim passes through, an operator, and every email it sends."""
    from services import email
    from surface.admin import router as admin_router
    from surface.discovery import router as discovery_router
    from surface.storefront import router as storefront_router

    app, tmp_path = env
    for r in (admin_router, discovery_router, storefront_router):
        app.include_router(r)
    monkeypatch.setenv("PLNT_CLOUD_OPERATORS", "boss@example.com")
    monkeypatch.setenv("PLNT_CLOUD_DEV_OTP", "1")
    sent: list[dict] = []
    monkeypatch.setattr(email, "send_email", lambda **kw: sent.append(kw) or False)

    owner, boss = TestClient(app), TestClient(app)
    _login(owner, monkeypatch)
    _login(boss, monkeypatch, email="boss@example.com")
    return app, owner, boss, sent


def _claim(c: TestClient, slug: str = TID, place_id: str = "pid-1"):
    return c.post("/v1/onboard/create", json={
        "slug": slug, "place_id": place_id, "name": "Bakasur Pizza Kitchen",
        "address": "Baner, Pune", "lat": 18.55, "lng": 73.78,
    })


def _confirm_address(c: TestClient, slug: str = TID) -> str:
    code = c.post(f"/v1/onboard/tenants/{slug}/verify/start",
                  json={"contact_email": "me@anywhere.com"}).json()["dev_code"]
    return c.post(f"/v1/onboard/tenants/{slug}/verify/confirm", json={"code": code}).json()["status"]


def _go_live(c: TestClient, slug: str = TID) -> int:
    return c.patch(f"/v1/admin/tenants/{slug}/publish", json={"published": True}).status_code


def _on_the_map(app) -> list[str]:
    return [b["tenant_id"] for b in TestClient(app).get("/v1/places/area").json()["businesses"]]


def test_a_claim_reaches_customers_only_after_an_operator_approves_it(claims):
    """The bug: the ownership code went to whatever address the claimer typed,
    and typing it back made the business theirs. Anyone could claim any shop
    on the map and take its bookings."""
    app, owner, boss, sent = claims
    stranger = TestClient(app)
    assert _claim(owner).status_code == 201
    assert _confirm_address(owner) == "review"

    # Confirming an address they typed themselves opens nothing.
    assert _go_live(owner) == 409
    assert stranger.get(f"/v1/tenants/{TID}/storefront").status_code == 404
    assert _on_the_map(app) == []
    # The claimer still sees their own page, to set it up.
    assert owner.get(f"/v1/tenants/{TID}/storefront").status_code == 200

    # The operator is told, and is given the Google listing to check against.
    assert [m["to"] for m in sent] == ["me@anywhere.com", "boss@example.com"]
    waiting = boss.get("/v1/admin/claims").json()["claims"]
    assert [(c["tenant_id"], c["owner_email"], c["contact"]) for c in waiting] == [
        (TID, EMAIL, "me@anywhere.com")]
    assert waiting[0]["maps_url"].endswith("place_id:pid-1")
    # Deciding is the operator's: the claimer cannot approve themselves.
    assert owner.get("/v1/admin/claims").status_code == 401
    assert owner.post(f"/v1/admin/claims/{TID}", json={"approve": True}).status_code == 401

    assert boss.post(f"/v1/admin/claims/{TID}", json={"approve": True}).json()["status"] == "verified"
    assert boss.get("/v1/admin/claims").json()["claims"] == []
    assert _go_live(owner) == 200
    page = stranger.get(f"/v1/tenants/{TID}/storefront")
    assert page.status_code == 200 and page.json()["business"]["verified"] is True
    assert _on_the_map(app) == [TID]
    # The owner is told, on the dashboard and by email.
    notes = owner.get(f"/v1/admin/tenants/{TID}/notifications").json()["notifications"]
    assert [n["title"] for n in notes] == ["Your claim is approved"]
    assert {m["to"] for m in sent[2:]} == {EMAIL, "me@anywhere.com"}


def test_a_declined_claim_comes_off_the_map_and_cannot_ask_again(claims):
    app, owner, boss, _ = claims
    stranger = TestClient(app)
    _claim(owner)
    _confirm_address(owner)
    boss.post(f"/v1/admin/claims/{TID}", json={"approve": True})
    assert _go_live(owner) == 200 and _on_the_map(app) == [TID]

    assert boss.post(f"/v1/admin/claims/{TID}", json={"approve": False}).json()["status"] == "declined"
    assert _on_the_map(app) == []
    assert stranger.get(f"/v1/tenants/{TID}/storefront").status_code == 404
    # It is a draft again, so approving it later does not put it back up unasked.
    assert owner.get(f"/v1/admin/tenants/{TID}/business").json()["published"] is False
    assert _go_live(owner) == 409
    # Typing a code again does not reopen it.
    again = owner.post(f"/v1/onboard/tenants/{TID}/verify/start", json={"contact_email": "me@anywhere.com"})
    assert again.json()["status"] == "declined" and again.json()["sent"] is False
    assert boss.post("/v1/admin/claims/nobody", json={"approve": True}).status_code == 404


def test_a_place_that_has_an_owner_cannot_be_claimed_again(claims, monkeypatch):
    app, owner, boss, _ = claims
    other = TestClient(app)
    _login(other, monkeypatch, email="second@example.com")

    # Until someone is approved, anyone may claim a place: whoever got there
    # first must not be able to keep the real owner out.
    assert _claim(owner).status_code == 201
    assert _confirm_address(owner) == "review"
    assert _claim(other, slug="bakasur-copy").status_code == 201
    assert _confirm_address(other, "bakasur-copy") == "review"
    # The operator sees both, each marked as a rival of the other.
    assert {c["tenant_id"]: c["same_place"] for c in boss.get("/v1/admin/claims").json()["claims"]} == {
        TID: ["bakasur-copy"], "bakasur-copy": [TID]}

    # Once one is approved the place is theirs.
    boss.post(f"/v1/admin/claims/{TID}", json={"approve": True})
    late = TestClient(app)
    _login(late, monkeypatch, email="third@example.com")
    refused = _claim(late, slug="bakasur-third")
    assert refused.status_code == 409 and "already has an owner" in refused.json()["detail"]
    # Another place, and a business that is not on Google at all, are not affected.
    assert _claim(late, slug="other-cafe", place_id="pid-2").status_code == 201
    assert _claim(late, slug="hand-made", place_id="manual:hand-made").status_code == 201
    assert _confirm_address(late, "hand-made") == "review"
    boss.post("/v1/admin/claims/hand-made", json={"approve": True})
    assert _claim(owner, slug="hand-made-two", place_id="manual:hand-made").status_code == 201


def test_a_sample_of_a_real_place_keeps_neither_its_owner_out_nor_its_pin(claims):
    """We show a business plnt with a sample of its own page. That must not
    stop the business joining, and once its own page is live the pin is its."""
    from surface.admin import provision_tenant_record

    app, owner, boss, _ = claims
    provision_tenant_record("bakasur-sample", display_name="Bakasur", extra={
        "business": {"name": "Bakasur Pizza Kitchen", "place_id": "pid-1", "lat": 18.55, "lng": 73.78},
        "verification": {"status": "verified", "method": "operator"},
        "owner_email": "boss@example.com", "published": True, "sample": True,
    })
    assert _on_the_map(app) == ["bakasur-sample"]
    assert _claim(owner).status_code == 201
    assert _confirm_address(owner) == "review"
    boss.post(f"/v1/admin/claims/{TID}", json={"approve": True})
    assert _on_the_map(app) == ["bakasur-sample"]       # approved, not live yet
    assert _go_live(owner) == 200
    assert _on_the_map(app) == [TID]


def test_only_its_owner_or_an_operator_can_delete_a_business(claims, env, monkeypatch):
    """Deleting was an operator only route, so an owner pressing Delete this
    business got an error. It must not open to everyone who can sign in."""
    from surface.admin import _load_meta, _save_meta

    app, owner, boss, _ = claims
    _, tmp_path = env
    _claim(owner)
    _claim(owner, slug="second-shop", place_id="pid-2")
    meta = _load_meta(TID)
    meta["staff_emails"] = ["helper@example.com"]
    _save_meta(TID, meta)

    helper, passer_by = TestClient(app), TestClient(app)
    _login(helper, monkeypatch, email="helper@example.com")
    _login(passer_by, monkeypatch, email="someone@else.com")
    # Someone the owner added runs the business, and cannot delete it.
    assert helper.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 200
    assert helper.delete(f"/v1/admin/tenants/{TID}").status_code == 403
    assert passer_by.delete(f"/v1/admin/tenants/{TID}").status_code == 403
    assert TestClient(app).delete(f"/v1/admin/tenants/{TID}").status_code == 401
    assert (tmp_path / "tenants" / TID).is_dir()

    assert owner.delete(f"/v1/admin/tenants/{TID}").status_code == 204
    assert not (tmp_path / "tenants" / TID).exists()
    assert boss.delete("/v1/admin/tenants/second-shop").status_code == 204
    assert owner.delete(f"/v1/admin/tenants/{TID}").status_code == 404


def test_the_owner_decides_who_else_runs_the_business(claims, monkeypatch):
    """A business had one sign in: the Google account that claimed it. A
    second person at the counter had to borrow it."""
    app, owner, boss, _ = claims
    _claim(owner)
    helper, stranger = TestClient(app), TestClient(app)
    _login(helper, monkeypatch, email="helper@example.com")
    _login(stranger, monkeypatch, email="someone@else.com")
    people = f"/v1/admin/tenants/{TID}/people"

    assert owner.get(people).json() == {"owner": EMAIL, "people": [], "can_change": True}
    assert helper.get(people).status_code == 403
    assert helper.get("/v1/onboard/me").json()["tenants"] == []

    # Typed as people type: capitals, spaces, the same address twice, their own.
    r = owner.put(people, json={"emails": [" Helper@Example.com ", "helper@example.com", EMAIL]})
    assert r.status_code == 200 and r.json()["people"] == ["helper@example.com"]
    assert owner.put(people, json={"emails": ["not an address"]}).status_code == 422
    assert owner.put(people, json={"emails": [f"p{i}@example.com" for i in range(11)]}).status_code == 422

    # The helper runs the business now, and it is on their dashboard.
    assert [t["tenant_id"] for t in helper.get("/v1/onboard/me").json()["tenants"]] == [TID]
    assert helper.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 200
    assert helper.patch(f"/v1/admin/tenants/{TID}/business", json={"phone": "02025431234"}).status_code == 200
    # They cannot add others or take the owner's place, and a stranger gets nothing.
    assert helper.get(people).json() == {"owner": EMAIL, "people": ["helper@example.com"], "can_change": False}
    assert helper.put(people, json={"emails": ["friend@example.com"]}).status_code == 403
    assert stranger.get(people).status_code == 403
    assert stranger.put(people, json={"emails": ["someone@else.com"]}).status_code == 403
    # An operator can change it too.
    assert boss.get(people).json()["can_change"] is True

    assert owner.put(people, json={"emails": []}).json()["people"] == []
    assert helper.get(f"/v1/admin/tenants/{TID}/bookings").status_code == 403
