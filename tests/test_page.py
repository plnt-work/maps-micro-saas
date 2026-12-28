"""The business page document: the default every business starts with, the
operations that change it, and what the customer is served."""
from __future__ import annotations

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
    tf.clear_cache()
    from surface.admin_v2 import router as admin
    from surface.storefront import router as storefront
    app = FastAPI()
    app.include_router(admin)
    app.include_router(storefront)
    _provision("Acupuncture clinic")
    yield TestClient(app)
    tf.clear_cache()


def _provision(category: str, tid: str = TID):
    from surface.admin import provision_tenant_record
    provision_tenant_record(tid, display_name=tid, extra={
        "business": {"name": "Sanjeevani", "address": "Karve Road", "category": category},
        "verification": {"status": "verified"},
    })


def _page(c: TestClient, tid: str = TID) -> dict:
    return c.get(f"/v1/admin/tenants/{tid}/page", headers=ADMIN).json()["page"]


def _public(c: TestClient, tid: str = TID) -> dict:
    return c.get(f"/v1/tenants/{tid}/storefront").json()["page"]


def _ops(c: TestClient, ops: list[dict], version: int | None = None, tid: str = TID):
    if version is None:
        version = _page(c, tid)["version"]
    return c.post(f"/v1/admin/tenants/{tid}/page/ops", headers=ADMIN,
                  json={"version": version, "ops": ops})


def test_a_business_has_a_page_before_its_owner_edits_it(c):
    """A business claimed before pages existed has nothing stored. It must
    still get a page, in a colour and wording that fit what it is."""
    page = _public(c)
    assert page["sign"] == {"colour": "bottle-green", "name_local": "", "hex": "#1E6B45"}
    assert [a["type"] for a in page["actions"]] == ["book", "ask", "call", "directions"]
    assert page["actions"][0]["label"] == "Book an appointment"
    assert [s["type"] for s in page["sections"]] == ["photos", "questions", "hours"]

    _provision("Restaurant", "annapurna")
    page = _public(c, "annapurna")
    assert page["sign"]["colour"] == "sindoor-red"
    assert page["actions"][0]["label"] == "Reserve a table"


def test_a_tenant_with_no_business_has_no_page(c):
    from surface.admin import provision_tenant_record
    provision_tenant_record("empty", display_name="empty", extra={"verification": {"status": "verified"}})
    assert c.get("/v1/tenants/empty/storefront").json()["page"] is None


def test_changes_reach_the_customer(c):
    r = _ops(c, [
        {"op": "set_sign", "colour": "rani-pink", "name_local": "संजीवनी क्लिनिक"},
        {"op": "add_section", "type": "services", "title": "Treatments", "at": 0, "data": {"items": [
            {"name": "Acupressure session", "note": "45 minutes", "price": "₹400"},
        ]}},
        {"op": "switch_section", "id": "photos", "on": False},
        {"op": "move_section", "id": "hours", "to": 1},
    ])
    assert r.status_code == 200, r.text
    assert r.json()["page"]["version"] == 1

    page = _public(c)
    assert page["sign"]["hex"] == "#B5174F" and page["sign"]["name_local"] == "संजीवनी क्लिनिक"
    # Photos is off: the customer does not get it, the owner still does.
    assert [s["type"] for s in page["sections"]] == ["services", "hours", "questions"]
    assert page["sections"][0]["title"] == "Treatments"
    assert page["sections"][0]["data"]["items"][0] == {
        "name": "Acupressure session", "note": "45 minutes", "price": "₹400", "fee": ""}
    owner = _page(c)
    assert [(s["type"], s["on"]) for s in owner["sections"]] == [
        ("services", True), ("hours", True), ("photos", False), ("questions", True)]


def test_one_bad_change_saves_none_of_them(c):
    """A list of changes is one edit. Saving the good half of it would leave
    a page nobody asked for, and a helper proposal half applied."""
    r = _ops(c, [
        {"op": "set_sign", "colour": "royal-blue"},
        {"op": "update_section", "id": "no-such-section", "title": "X"},
    ])
    assert r.status_code == 422
    assert "change 2" in r.json()["detail"]
    page = _page(c)
    assert page["version"] == 0 and page["sign"]["colour"] == "bottle-green"


def test_a_change_made_against_an_old_page_is_refused(c):
    """Two editors (two tabs, or the helper and the owner) hold the same
    version. The second save must not overwrite the first one unseen."""
    assert _ops(c, [{"op": "set_sign", "colour": "royal-blue"}], version=0).status_code == 200
    r = _ops(c, [{"op": "set_sign", "colour": "slate"}], version=0)
    assert r.status_code == 409
    assert _page(c)["sign"]["colour"] == "royal-blue"


def test_common_questions_are_the_agents_question_bank(c):
    """The page and the chat agent answer from one list. A second copy inside
    the page would go stale the first time either one is edited."""
    from surface.admin import _load_meta

    items = [{"q": "Do I need a doctor's note?", "a": "No."}]
    assert _ops(c, [{"op": "update_section", "id": "questions", "data": {"items": items}}]).status_code == 200
    assert c.get(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN).json()["faqs"] == items
    stored = _load_meta(TID)["page"]["sections"]
    assert next(s for s in stored if s["type"] == "questions")["data"] == {}

    # Edited through the old route: the page shows the new list.
    newer = [{"q": "Can I pay by UPI?", "a": "Yes."}]
    c.put(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN, json={"faqs": newer})
    shown = next(s for s in _public(c)["sections"] if s["type"] == "questions")
    assert shown["data"]["items"] == newer

    # Taking the section off the page leaves the agent its answers.
    assert _ops(c, [{"op": "remove_section", "id": "questions"}]).status_code == 200
    assert c.get(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN).json()["faqs"] == newer


@pytest.mark.parametrize("typed, stored", [
    ("instagram.com/sanjeevani", "https://instagram.com/sanjeevani"),
    ("https://example.com/menu.pdf", "https://example.com/menu.pdf"),
    ("tel:+912012345678", "tel:+912012345678"),
])
def test_a_link_is_stored_as_a_full_link(c, typed, stored):
    r = _ops(c, [{"op": "add_section", "type": "links",
                  "data": {"items": [{"label": "Instagram", "url": typed}]}}])
    assert r.status_code == 200, r.text
    links = next(s for s in _public(c)["sections"] if s["type"] == "links")
    assert links["data"]["items"][0]["url"] == stored


@pytest.mark.parametrize("url", [
    "javascript:alert(1)", "JaVaScRiPt://example.com/%0aalert(1)",
    "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "file:///etc/passwd",
])
def test_a_link_that_runs_script_never_reaches_the_page(c, url):
    """The link is drawn as an anchor on a public page. Whatever is stored
    must open as a web address, a call or an email, and nothing else."""
    r = _ops(c, [{"op": "add_section", "type": "links",
                  "data": {"items": [{"label": "Menu", "url": url}]}}])
    for s in _public(c)["sections"]:
        for item in s["data"].get("items", []):
            assert item.get("url", "https://").startswith(("https://", "http://", "mailto:", "tel:"))
    assert r.status_code == 422 or _page(c)["version"] == 1


@pytest.mark.parametrize("op, says", [
    ({"op": "add_section", "type": "carousel"}, "not a kind of section"),
    ({"op": "add_section", "type": "photos"}, "already has Photos"),
    ({"op": "add_section", "type": "text"}, "Text is needed"),
    ({"op": "add_section", "type": "services", "data": {"items": [{"price": "₹10"}]}}, "Name is needed"),
    ({"op": "add_section", "type": "services", "data": {"html": "<b>x</b>"}}, "no field 'html'"),
    ({"op": "update_section", "id": "hours", "title": "H" * 41}, "longer than 40"),
    ({"op": "update_section", "id": "hours", "title": "  "}, "needs a heading"),
    ({"op": "move_section", "id": "hours", "to": 9}, "not on the page"),
    ({"op": "switch_section", "id": "hours", "on": "yes"}, "on or off"),
    ({"op": "set_sign", "colour": "#ff00ff"}, "not one of the sign colours"),
    ({"op": "set_actions", "actions": []}, "at least one button"),
    ({"op": "set_actions", "actions": [{"type": "book"}, {"type": "book"}]}, "one Book button"),
    ({"op": "set_actions", "actions": [{"type": "link", "label": "Menu"}]}, "Link is needed"),
    ({"op": "set_actions", "actions": [{"type": "link", "url": "https://x.example"}]}, "needs its text"),
    ({"op": "set_actions", "actions": [{"type": "whatsapp", "number": "98765 43210"}]}, "country code"),
    ({"op": "set_actions", "actions": [{"type": "pay"}]}, "not a kind of button"),
    ({"op": "paint_it_black"}, "not something a page can do"),
])
def test_a_change_the_page_cannot_take_is_refused_with_its_reason(c, op, says):
    r = _ops(c, [op])
    assert r.status_code == 422, r.text
    assert says in r.json()["detail"]
    assert _page(c)["version"] == 0


def test_a_page_holds_twelve_sections_at_most(c):
    text = {"op": "add_section", "type": "text", "data": {"body": "Hello"}}
    assert _ops(c, [text] * 9).status_code == 200          # 3 default + 9
    r = _ops(c, [text])
    assert r.status_code == 422 and "12 sections" in r.json()["detail"]


def test_buttons_are_cleaned_and_kept_in_order(c):
    r = _ops(c, [{"op": "set_actions", "actions": [
        {"type": "whatsapp", "label": "Order on WhatsApp", "number": "+91 98765-43210"},
        {"type": "book", "questions": [{"label": "  Age ", "required": True}, {"label": "First visit?"}]},
        {"type": "link", "label": "Menu", "url": "example.com/menu"},
        {"type": "call"},
    ]}])
    assert r.status_code == 200, r.text
    assert _public(c)["actions"] == [
        {"type": "whatsapp", "label": "Order on WhatsApp", "number": "919876543210"},
        {"type": "book", "label": "Book an appointment", "questions": [
            {"label": "Age", "choices": "", "required": True}, {"label": "First visit?", "choices": "", "required": False}]},
        {"type": "link", "label": "Menu", "url": "https://example.com/menu"},
        {"type": "call", "label": "Call"},
    ]


def test_only_the_owner_can_read_or_change_the_page_document(c):
    assert c.get(f"/v1/admin/tenants/{TID}/page").status_code == 401
    r = c.post(f"/v1/admin/tenants/{TID}/page/ops",
               json={"version": 0, "ops": [{"op": "set_sign", "colour": "slate"}]})
    assert r.status_code == 401
    assert _page(c)["sign"]["colour"] == "bottle-green"


def test_the_registry_describes_every_kind_the_page_accepts(c):
    """The editor draws its forms from this list and the helper is told it.
    A kind that is accepted but not listed could never be added by hand."""
    from tenancy import page

    reg = c.get(f"/v1/admin/tenants/{TID}/page", headers=ADMIN).json()["registry"]
    assert set(reg["sections"]) == set(page.SECTION_TYPES)
    assert set(reg["actions"]) == set(page.ACTION_TYPES)
    assert reg["colours"] == page.SIGN_COLOURS
    for kind in list(reg["sections"].values()) + list(reg["actions"].values()):
        assert kind["name"] and kind["purpose"]
        for spec in kind["fields"].values():
            assert spec["type"] in page._CLEAN
            if spec["type"] == "list":
                assert spec["each"] and spec["add"] and spec["max"]
            for item in spec.get("item", {}).values():
                assert item["type"] in page._CLEAN


def test_a_question_keeps_the_answers_to_tap(c):
    """The booking screen shows a question's answers as buttons ("Under 12",
    "12 to 40"). Lost on save, the customer would have to type an age the
    clinic wanted as one of four."""
    r = _ops(c, [{"op": "set_actions", "actions": [{"type": "book", "questions": [
        {"label": "How old is the patient?", "choices": " Under 12, 12 to 40 ,40 to 60, Over 60 ", "required": True},
    ]}]}])
    assert r.status_code == 200, r.text
    [q] = _public(c)["actions"][0]["questions"]
    assert q["choices"] == "Under 12, 12 to 40 ,40 to 60, Over 60"


def test_about_can_name_the_person_who_greets_people(c):
    """The page's person card ("Dr. Asha Kulkarni, Family doctor since 2009")
    comes from the About section's name and line."""
    r = _ops(c, [{"op": "add_section", "type": "text", "data": {
        "name": "Dr. Asha Kulkarni", "line": "Family doctor since 2009", "body": "Namaste."}}])
    assert r.status_code == 200, r.text
    [about] = [s for s in _public(c)["sections"] if s["type"] == "text"]
    assert about["data"] == {"name": "Dr. Asha Kulkarni", "line": "Family doctor since 2009", "body": "Namaste."}


def test_a_booking_fee_is_whole_rupees_however_it_is_typed():
    """A fee is charged, so "₹1,200" has to mean 1200 and "12.50" or "two
    hundred" must be refused, not stored as text nobody can charge."""
    from tenancy.page import PageError, _clean_amount

    spec = {"type": "amount", "label": "Booking fee", "max": 12}
    for typed, kept in (("₹1,200", "1200"), ("Rs 200", "200"), ("rs.50", "50"), ("INR 75", "75"),
                        (" 300 ", "300"), (250, "250"), ("0", ""), ("", ""), (None, ""), ("007", "7")):
        assert _clean_amount(typed, spec, "Booking fee") == kept, typed
    for wrong in ("12.50", "two hundred", "-200", "200000", True):
        with pytest.raises(PageError):
            _clean_amount(wrong, spec, "Booking fee")
