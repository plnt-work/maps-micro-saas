"""Slice-3 admin v2 endpoint tests — seeded tenant against a tmp PLNT_CLOUD_HOME.

Covers the contract in web/src/lib/api/admin-v2.ts: bookings (merged
ledgers + filters), sessions/transcript derived from audit events,
marketplace catalog, and the filesystem install/patch/uninstall flow
whose semantics the slice-2 loader consumes.
"""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN_TOKEN = "test-admin-token"
AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
TID = "t1"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """Isolated PLNT_CLOUD_HOME + a minimal app mounting only admin v2."""
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", ADMIN_TOKEN)

    from memory import memori_adapter as ma
    from tenancy import factory as tf
    from workflows import bookings_store as bs
    from services import orders_store as os_
    from microagents import loader

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()

    from surface.admin_v2 import router, marketplace_router
    app = FastAPI()
    app.include_router(router)
    app.include_router(marketplace_router)
    yield TestClient(app), tmp_path

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()


def _seed_bookings():
    from workflows.bookings_store import bookings_for
    from services.orders_store import orders_for

    store = bookings_for(TID)
    store.upsert_confirmed(
        idempotency_key="k1", booking_id="bkg_1", business_id="biz-1",
        slot="2026-08-08T19:00:00", user_contact="user-a",
    )
    store.upsert_confirmed(
        idempotency_key="k2", booking_id="bkg_2", business_id="biz-1",
        slot="2026-08-09T20:00:00", user_contact="user-b",
    )
    store.cancel("bkg_2", "test")
    orders_for(TID).create_order(
        tenant_id=TID, user_id="user-a", place_id="biz-2", venue_name="Venue",
        date="2026-08-09", slot="10:00", pro_id="pro-1",
        services=[{"id": "s1", "name": "cut", "duration_min": 30, "price_cents": 500}],
        idempotency_key="ok1",
    )


def _seed_audit():
    from tenancy.audit import write_event

    for role in ("classify_intent", "resolve_business", "synthesize_response"):
        write_event(tenant_id=TID, session_id="s1", user_id="user-a", role=role)
    for role in ("classify_intent", "synthesize_response"):
        write_event(tenant_id=TID, session_id="s2", user_id="user-b", role=role)


def _seed_transcript_audit():
    """Audit events carrying real conversation text (the workflow persists
    the user message on classify_intent and the say on the synth role)."""
    from tenancy.audit import write_event

    write_event(tenant_id=TID, session_id="s1", user_id="user-a",
                role="classify_intent", text="table for two tonight")
    write_event(tenant_id=TID, session_id="s1", user_id="user-a",
                role="resolve_business")  # internal trace, no text
    write_event(tenant_id=TID, session_id="s1", user_id="user-a",
                role="synthesize_response", text="Sure — 7pm or 8pm work?")


def _provision_business():
    from surface.admin import provision_tenant_record

    provision_tenant_record(TID, display_name="T One", extra={
        "business": {"name": "Bakasur", "address": "MG Rd"},
    })


# ─────────────────────────────────────────────────────────── auth


def test_bad_token_rejected(client):
    c, _ = client
    r = c.get(f"/v1/admin/tenants/{TID}/bookings", headers={"Authorization": "Bearer nope"})
    assert r.status_code == 401


# ─────────────────────────────────────────────────────────── bookings


def test_bookings_list_and_filters(client):
    c, _ = client
    _seed_bookings()

    r = c.get(f"/v1/admin/tenants/{TID}/bookings", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 3
    assert len(body["bookings"]) == 3
    for b in body["bookings"]:
        assert set(b) == {
            "booking_id", "user_id", "business_id", "slot",
            "status", "idempotency_key", "created_at",
            "party_size", "customer_name", "customer_email", "customer_phone", "vertical", "notes",
            "deposit_cents", "payment_status", "currency", "came",
        }

    r = c.get(f"/v1/admin/tenants/{TID}/bookings?status=cancelled", headers=AUTH)
    body = r.json()
    assert body["total"] == 1
    assert body["bookings"][0]["booking_id"] == "bkg_2"

    r = c.get(f"/v1/admin/tenants/{TID}/bookings?user_id=user-a", headers=AUTH)
    body = r.json()
    assert body["total"] == 2
    assert {b["user_id"] for b in body["bookings"]} == {"user-a"}

    r = c.get(f"/v1/admin/tenants/{TID}/bookings?limit=1", headers=AUTH)
    body = r.json()
    assert body["total"] == 3 and len(body["bookings"]) == 1


# ─────────────────────────────────────────────────────────── sessions + transcript


def test_sessions_derived_from_audit(client):
    c, _ = client
    _seed_audit()

    r = c.get(f"/v1/admin/tenants/{TID}/sessions", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 2
    by_sid = {s["session_id"]: s for s in body["sessions"]}
    # Two things were said in s1. The step in between (resolve_business) is
    # the agent working, and an owner told "3 messages" would look for a third.
    assert by_sid["s1"]["message_count"] == 2
    assert by_sid["s1"]["user_id"] == "user-a"
    assert by_sid["s1"]["status"] == "active"  # just written
    assert by_sid["s1"]["started_at"] <= by_sid["s1"]["last_message_at"]

    r = c.get(f"/v1/admin/tenants/{TID}/sessions?user_id=user-b", headers=AUTH)
    body = r.json()
    assert body["total"] == 1
    assert body["sessions"][0]["session_id"] == "s2"


def test_a_chat_is_listed_with_the_last_thing_the_customer_said(client):
    """The list of chats shows one line of each. It must be the customer's
    own words, never the agent's reply and never a step with no words."""
    c, _ = client
    from tenancy.audit import write_event

    _seed_transcript_audit()
    write_event(tenant_id=TID, session_id="s1", user_id="user-a",
                role="classify_intent", text="make it 8pm")
    write_event(tenant_id=TID, session_id="s1", user_id="user-a",
                role="synthesize_response", text="Booked for 8pm.")

    chat = c.get(f"/v1/admin/tenants/{TID}/sessions", headers=AUTH).json()["sessions"][0]
    assert chat["preview"] == "make it 8pm"
    assert chat["message_count"] == 4


def test_a_customer_is_known_by_the_name_given_with_a_booking(client):
    """The id a browser is handed is not a name. Someone who booked gave one,
    and their chats and their row under Customers must carry it. A visitor
    who never booked comes back with no name, not with somebody else's."""
    c, _ = client
    from tenancy.audit import write_event
    from workflows.bookings_store import bookings_for

    store = bookings_for(TID)
    # Three bookings, oldest first: the name they used to give, the name they
    # give now, and one that carried no name. The newest name given is theirs:
    # an old one must not win, and a nameless booking must not blank it.
    for n, (name, email) in enumerate([("A K", "old@example.com"),
                                       ("Asha Kulkarni", "asha@example.com"), (None, None)]):
        store.upsert_confirmed(
            idempotency_key=f"k{n}", booking_id=f"bkg_{n}", business_id="biz-1",
            slot=f"2026-08-0{n + 7}T19:00:00", user_contact="web-4fef",
            customer_name=name, customer_email=email,
        )
    write_event(tenant_id=TID, session_id="s1", user_id="web-4fef", role="classify_intent", text="hi")
    write_event(tenant_id=TID, session_id="s2", user_id="web-9c1d", role="classify_intent", text="open today?")

    known = {"name": "Asha Kulkarni", "email": "asha@example.com"}
    nobody = {"name": "", "email": ""}
    pick = lambda row: {k: row[k] for k in ("name", "email")}  # noqa: E731

    chats = {s["session_id"]: s for s in c.get(f"/v1/admin/tenants/{TID}/sessions", headers=AUTH).json()["sessions"]}
    assert pick(chats["s1"]) == known
    assert pick(chats["s2"]) == nobody

    people = {u["user_id"]: u for u in c.get(f"/v1/admin/tenants/{TID}/users", headers=AUTH).json()["users"]}
    assert pick(people["web-4fef"]) == known
    assert pick(people["web-9c1d"]) == nobody

    one = c.get(f"/v1/admin/tenants/{TID}/users/web-4fef", headers=AUTH).json()
    assert pick(one) == known and len(one["bookings"]) == 3
    assert pick(c.get(f"/v1/admin/tenants/{TID}/users/web-9c1d", headers=AUTH).json()) == nobody


def test_transcript_returns_text_and_business(client):
    c, _ = client
    _provision_business()
    _seed_transcript_audit()

    r = c.get(f"/v1/admin/tenants/{TID}/sessions/s1/transcript", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["business"] == {"name": "Bakasur"}
    turns = body["transcript"]
    # Only events carrying real text render; internal trace (resolve_business)
    # is excluded. classify_intent → user, synth → agent.
    assert [t["role"] for t in turns] == ["user", "agent"]
    assert turns[0]["text"] == "table for two tonight"
    assert turns[1]["text"] == "Sure — 7pm or 8pm work?"
    for t in turns:
        assert isinstance(t["ts"], float)


def test_transcript_unknown_tenant_404(client):
    c, _ = client
    r = c.get(f"/v1/admin/tenants/{TID}/sessions/s1/transcript", headers=AUTH)
    assert r.status_code == 404


# ─────────────────────────────────────────────────────────── users


def test_users_aggregate_audit_and_bookings(client):
    c, _ = client
    _seed_bookings()
    _seed_audit()

    r = c.get(f"/v1/admin/tenants/{TID}/users", headers=AUTH)
    users = {u["user_id"]: u for u in r.json()["users"]}
    assert users["user-a"]["sessions"] == 1
    assert users["user-a"]["bookings"] == 2  # ledger + order
    assert users["user-b"]["bookings"] == 1

    r = c.get(f"/v1/admin/tenants/{TID}/users/user-a", headers=AUTH)
    detail = r.json()
    assert detail["user_id"] == "user-a"
    assert len(detail["bookings"]) == 2
    assert len(detail["sessions"]) == 1


# ─────────────────────────────────────────────────────────── marketplace


def test_marketplace_catalog(client):
    c, _ = client
    r = c.get("/v1/marketplace/agents", headers=AUTH)
    assert r.status_code == 200
    agents = r.json()["agents"]
    assert len(agents) == 6
    slugs = {a["slug"] for a in agents}
    assert slugs == {
        "booking-restaurant", "booking-salon", "intake-clinic", "booking-appointments",
        "enquiry-generic", "review-responder",
    }

    r = c.get("/v1/marketplace/agents?vertical=restaurant", headers=AUTH)
    slugs = {a["slug"] for a in r.json()["agents"]}
    # vertical match + "any" agents; salon/clinic excluded.
    assert "booking-restaurant" in slugs
    assert "enquiry-generic" in slugs
    assert "booking-salon" not in slugs and "intake-clinic" not in slugs


def test_a_deposit_is_not_offered_while_no_payment_can_be_taken(client, monkeypatch):
    """An owner could set a deposit on a service with no way to take one. The
    form took it, and it was never collected."""
    c, _ = client
    monkeypatch.delenv("STRIPE_SECRET_KEY", raising=False)
    by_slug = {a["slug"]: a for a in c.get("/v1/marketplace/agents", headers=AUTH).json()["agents"]}
    for slug in ("booking-restaurant", "booking-salon"):
        offered = by_slug[slug]["config_schema"]
        assert "deposit_cents" not in offered, slug
        assert {"reminder_minutes", "confirm_customer", "allow_guest"} <= set(offered), slug


def test_marketplace_surfaces_config_schema(client, monkeypatch):
    c, _ = client
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_for_this_test")
    r = c.get("/v1/marketplace/agents", headers=AUTH)
    by_slug = {a["slug"]: a for a in r.json()["agents"]}

    rest = by_slug["booking-restaurant"]["config_schema"]
    assert set(rest) == {"open_hours", "turn_minutes", "party_min", "party_max",
                         "capacity_per_slot", "deposit_cents", "reminder_minutes",
                         "confirm_customer", "allow_guest"}
    assert rest["capacity_per_slot"]["default"] == 5
    assert rest["turn_minutes"]["default"] == 90
    assert rest["party_max"]["default"] == 8
    assert rest["deposit_cents"]["default"] == 0
    assert rest["reminder_minutes"]["default"] == 30
    assert rest["confirm_customer"]["default"] is True
    assert rest["allow_guest"]["default"] is True

    salon = by_slug["booking-salon"]["config_schema"]
    assert set(salon) == {"services", "stylists", "deposit_cents",
                          "reminder_minutes", "confirm_customer", "allow_guest"}

    # enquiry declares no house-rules config.
    assert by_slug["enquiry-generic"]["config_schema"] == {}


# ─────────────────────────────────────────────────────────── business patch


def test_patch_business_updates_location(client):
    c, _ = client
    from surface.admin import provision_tenant_record
    provision_tenant_record(TID, display_name="T One", extra={
        "business": {"name": "Bakasur", "address": "old"},
    })

    r = c.patch(f"/v1/admin/tenants/{TID}/business", headers=AUTH,
                json={"lat": 1.5, "lng": 2.5, "address": "new"})
    assert r.status_code == 200
    biz = r.json()
    assert biz["lat"] == 1.5 and biz["lng"] == 2.5 and biz["address"] == "new"
    assert biz["name"] == "Bakasur"  # untouched fields preserved

    # PATCH persisted; re-patch a single field leaves the rest.
    r = c.patch(f"/v1/admin/tenants/{TID}/business", headers=AUTH, json={"lat": 9.9})
    assert r.json()["lat"] == 9.9 and r.json()["lng"] == 2.5


def test_saving_business_details_returns_what_a_read_returns(client):
    """The dashboard keeps the record a save hands back. If it lacked the
    live and verified flags, an owner who corrects their phone number would
    be told their business is off the map and must be verified again."""
    c, _ = client
    from surface.admin import provision_tenant_record
    provision_tenant_record(TID, display_name="T One", extra={
        "business": {"name": "Bakasur", "address": "MG Rd", "lat": 1.0, "lng": 2.0, "website": "https://old.example"},
        "published": True, "owner_email": "owner@example.com",
    })

    saved = c.patch(f"/v1/admin/tenants/{TID}/business", headers=AUTH,
                    json={"phone": "+91 20 5550 0142", "website": ""}).json()
    assert saved == c.get(f"/v1/admin/tenants/{TID}/business", headers=AUTH).json()
    assert saved["published"] is True and saved["owner_email"] == "owner@example.com"
    # A field the owner emptied is emptied, not left as it was.
    assert saved["phone"] == "+91 20 5550 0142" and saved["website"] == ""


@pytest.mark.parametrize("category, kind", [
    ("Acupressure clinic", "clinic"),
    ("Cafe", "restaurant"),
    ("Hair salon and spa", "salon"),
    ("Law firm", ""),
    (None, ""),
])
def test_a_business_is_told_its_kind_from_its_category(client, category, kind):
    """The dashboard offers a business the agents made for its kind. A clinic
    whose kind is not worked out is offered a table booking agent."""
    c, _ = client
    from surface.admin import provision_tenant_record
    provision_tenant_record(TID, display_name="T One", extra={"business": {"name": "B", "category": category}})
    assert c.get(f"/v1/admin/tenants/{TID}/business", headers=AUTH).json()["kind"] == kind


def test_patch_business_unknown_tenant_404(client):
    c, _ = client
    r = c.patch(f"/v1/admin/tenants/{TID}/business", headers=AUTH, json={"lat": 1.0})
    assert r.status_code == 404


# ─────────────────────────────────────────────────────────── install flow


def test_install_creates_bundle_and_reload(client):
    c, tmp_path = client
    r = c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    assert r.status_code == 201
    row = r.json()
    assert row["slug"] == "booking-restaurant"
    assert row["version"] == "0.9.1"
    assert row["enabled"] is True
    assert row["config"]["party_size_default"] == 2

    agents_dir = tmp_path / "tenants" / TID / "agents"
    bundle = agents_dir / "booking-restaurant@0.9.1"
    assert (bundle / "skill.toml").exists()
    assert (bundle / "prompt.md").exists()
    assert (bundle / "config.json").exists()
    assert (agents_dir / ".reload").exists()

    r = c.get(f"/v1/admin/tenants/{TID}/agents", headers=AUTH)
    rows = r.json()["agents"]
    assert len(rows) == 1
    assert rows[0]["slug"] == "booking-restaurant"
    assert rows[0]["enabled"] is True
    assert rows[0]["conversation_count"] == 0
    assert rows[0]["last_used_at"] is None


def test_patch_toggles_disabled_marker(client):
    c, tmp_path = client
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    bundle = tmp_path / "tenants" / TID / "agents" / "booking-restaurant@0.9.1"

    r = c.patch(
        f"/v1/admin/tenants/{TID}/agents/booking-restaurant",
        headers=AUTH, json={"enabled": False},
    )
    assert r.status_code == 200
    assert r.json()["enabled"] is False
    assert (bundle / "disabled").exists()

    r = c.get(f"/v1/admin/tenants/{TID}/agents", headers=AUTH)
    assert r.json()["agents"][0]["enabled"] is False

    r = c.patch(
        f"/v1/admin/tenants/{TID}/agents/booking-restaurant",
        headers=AUTH, json={"enabled": True, "config": {"tone": "warm"}},
    )
    assert r.json()["enabled"] is True
    assert not (bundle / "disabled").exists()
    assert r.json()["config"]["tone"] == "warm"
    assert r.json()["config"]["party_size_default"] == 2  # merge, not replace


def test_uninstall_moves_to_trash(client):
    c, tmp_path = client
    c.post(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)

    r = c.delete(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    assert r.status_code == 204
    agents_dir = tmp_path / "tenants" / TID / "agents"
    assert not (agents_dir / "booking-restaurant@0.9.1").exists()
    assert (agents_dir / ".trash" / "booking-restaurant@0.9.1").is_dir()

    r = c.get(f"/v1/admin/tenants/{TID}/agents", headers=AUTH)
    assert r.json()["agents"] == []

    r = c.delete(f"/v1/admin/tenants/{TID}/agents/booking-restaurant", headers=AUTH)
    assert r.status_code == 404


def test_install_unavailable_slug_409(client, monkeypatch):
    # All catalog agents are now available, so mark one unavailable in-memory
    # to exercise the 409 guard.
    c, _ = client
    import surface.admin_v2 as av2

    real = av2._catalog_entry

    def _patched(slug):
        entry = real(slug)
        if entry and slug == "intake-clinic":
            return {**entry, "available": False}
        return entry

    monkeypatch.setattr(av2, "_catalog_entry", _patched)
    r = c.post(f"/v1/admin/tenants/{TID}/agents/intake-clinic", headers=AUTH)
    assert r.status_code == 409


def test_install_intake_clinic_succeeds(client):
    c, tmp_path = client
    r = c.post(f"/v1/admin/tenants/{TID}/agents/intake-clinic", headers=AUTH)
    assert r.status_code == 201, r.text
    row = r.json()
    assert row["slug"] == "intake-clinic"
    assert row["version"] == "0.1.0"
    assert row["enabled"] is True
    bundle = tmp_path / "tenants" / TID / "agents" / "intake-clinic@0.1.0"
    assert (bundle / "skill.toml").exists()
    assert (bundle / "prompt.md").exists()


def test_an_agent_with_nowhere_to_show_its_work_cannot_be_added(client):
    """Review replies drafts a reply, and no screen shows the draft. Offered
    as working, it would sit in the owner's list and do nothing they can see."""
    c, tmp_path = client
    r = c.post(f"/v1/admin/tenants/{TID}/agents/review-responder", headers=AUTH)
    assert r.status_code == 409, r.text
    assert not (tmp_path / "tenants" / TID / "agents" / "review-responder@0.1.0").exists()
    listed = {a["slug"]: a for a in c.get("/v1/marketplace/agents", headers=AUTH).json()["agents"]}
    assert listed["review-responder"]["available"] is False


def test_install_unknown_slug_404(client):
    c, _ = client
    r = c.post(f"/v1/admin/tenants/{TID}/agents/does-not-exist", headers=AUTH)
    assert r.status_code == 404


def test_patch_uninstalled_404(client):
    c, _ = client
    r = c.patch(
        f"/v1/admin/tenants/{TID}/agents/booking-restaurant",
        headers=AUTH, json={"enabled": False},
    )
    assert r.status_code == 404
