"""The page helper: it proposes operations, the server checks them and writes
their summary, and nothing is saved until the owner applies them."""
from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

ADMIN = {"Authorization": "Bearer tok"}
TID = "sanjeevani"
URL = f"/v1/admin/tenants/{TID}/page"


class _Model:
    """Stands in for the model: replies from a script, keeps what it was sent."""

    def __init__(self, *replies):
        self.replies, self.seen = list(replies), []

    def __call__(self, skill, *, ctx, inputs, memori=None):
        from microagents.agent_loop import LoopResult

        self.seen.append({"role": skill.role, "tenant": ctx.tenant_id, **inputs})
        reply = self.replies.pop(0)
        if reply is None:
            return LoopResult(output={}, steps=0, transcript=[], error="Gemini call failed: HTTP 403")
        return LoopResult(output=reply, steps=1, transcript=[], error=None)


@pytest.fixture()
def c(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    from microagents import loader
    from tenancy import factory as tf
    for m in (tf, loader):
        m.clear_cache()
    from surface.admin import provision_tenant_record
    from surface.admin_v2 import router
    provision_tenant_record(TID, display_name=TID, extra={
        "business": {"name": "Sanjeevani", "category": "Acupuncture clinic"}})
    app = FastAPI()
    app.include_router(router)
    yield TestClient(app)
    for m in (tf, loader):
        m.clear_cache()


def _model(monkeypatch, *replies) -> _Model:
    from microagents import agent_loop
    m = _Model(*replies)
    monkeypatch.setattr(agent_loop, "run_skill", m)
    return m


def _ask(c: TestClient, message: str, **kw):
    return c.post(f"{URL}/helper", headers=ADMIN, json={"message": message, **kw})


def _page(c: TestClient) -> dict:
    return c.get(URL, headers=ADMIN).json()["page"]


TREATMENTS = {"op": "add_section", "type": "services", "title": "Treatments", "at": 0, "data": {"items": [
    {"name": "Acupressure session", "note": "45 minutes", "price": "₹400"},
    {"name": "Sujok therapy", "note": "30 minutes", "price": "₹300"},
]}}


def test_a_proposal_changes_nothing_until_the_owner_applies_it(c, monkeypatch):
    """The helper proposes; the owner applies. A helper that saved its own
    changes could rewrite a page on a misread sentence."""
    _model(monkeypatch, {"say": "Here is what I would change.", "ops": [
        TREATMENTS, {"op": "switch_section", "id": "photos", "on": False},
        {"op": "set_sign", "colour": "rani-pink"},
    ]})
    r = _ask(c, "add my treatments, hide photos, make the sign pink")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["say"] == "Here is what I would change."
    assert body["proposal"]["version"] == 0
    assert body["proposal"]["changes"] == [
        "Add Treatments, with 2 lines", "Hide Photos", "Sign colour: rani pink"]

    before = _page(c)
    assert before["version"] == 0 and before["sign"]["colour"] == "bottle-green"
    assert [s["type"] for s in before["sections"]] == ["photos", "questions", "hours"]

    # Apply is the editor's own door, with the version the proposal was checked against.
    r = c.post(f"{URL}/ops", headers=ADMIN, json={"version": body["proposal"]["version"],
                                                  "ops": body["proposal"]["ops"]})
    assert r.status_code == 200, r.text
    after = _page(c)
    assert after["sign"]["colour"] == "rani-pink"
    assert [(s["title"], s["on"]) for s in after["sections"]][:2] == [("Treatments", True), ("Photos", False)]


def test_a_proposal_the_page_would_refuse_goes_back_to_the_helper_once(c, monkeypatch):
    """A model gets an id or a field wrong now and then. The owner should see
    the corrected proposal, not an Apply button that fails."""
    m = _model(monkeypatch,
               {"say": "Hiding it.", "ops": [{"op": "switch_section", "id": "gallery", "on": False}]},
               {"say": "Hiding your photos.", "ops": [{"op": "switch_section", "id": "photos", "on": False}]})
    body = _ask(c, "hide the photos").json()
    assert body["proposal"]["changes"] == ["Hide Photos"]
    assert [s["refused"] for s in m.seen] == ["", "change 1: the page has no section 'gallery'"]


def test_after_two_refusals_the_owner_is_told_why_and_offered_nothing_to_apply(c, monkeypatch):
    bad = {"say": "Done.", "ops": [{"op": "add_section", "type": "services",
                                    "data": {"items": [{"price": "₹100"}]}}]}
    m = _model(monkeypatch, bad, bad)
    body = _ask(c, "add a price list").json()
    assert body["proposal"] is None
    assert "Name is needed" in body["say"] and "by hand" in body["say"]
    assert len(m.seen) == 2
    assert _page(c)["version"] == 0


def test_a_reply_with_no_operations_is_only_a_reply(c, monkeypatch):
    _model(monkeypatch, {"say": "What should the session cost?", "ops": []})
    assert _ask(c, "add acupressure to my price list").json() == {
        "say": "What should the session cost?", "proposal": None}


def test_the_helper_being_down_is_said_plainly(c, monkeypatch):
    _model(monkeypatch, None)
    r = _ask(c, "hide the photos")
    assert r.status_code == 503
    assert r.json()["detail"] == "The helper cannot answer right now. You can still make the change by hand."


def test_the_helper_is_given_this_page_its_kinds_and_a_bounded_history(c, monkeypatch):
    m = _model(monkeypatch, {"say": "ok", "ops": []})
    history = [{"who": "owner", "text": f"turn {n} " + "x" * 900} for n in range(12)]
    _ask(c, "  hide the photos  " + "y" * 2000, history=history)
    seen = m.seen[0]
    assert seen["role"] == "page-helper" and seen["tenant"] == TID
    assert seen["business"] == {"name": "Sanjeevani", "category": "Acupuncture clinic"}
    assert [s["id"] for s in seen["page"]["sections"]] == ["photos", "questions", "hours"]
    assert set(seen["kinds"]) == {"sections", "actions", "colours", "limits"}
    assert seen["message"].startswith("hide the photos") and len(seen["message"]) == 1000
    assert len(seen["history"]) == 8 and seen["history"][-1]["text"].startswith("turn 11")
    assert all(len(t["text"]) <= 500 for t in seen["history"])


def test_only_the_owner_can_ask_and_an_empty_ask_is_refused(c, monkeypatch):
    m = _model(monkeypatch, {"say": "ok", "ops": []})
    assert c.post(f"{URL}/helper", json={"message": "make the sign pink"}).status_code == 401
    assert _ask(c, "   ").status_code == 422
    assert m.seen == []


def test_the_summary_is_written_from_the_operations_not_by_the_helper(c):
    """The slip the owner reads before Apply must say what Apply does. It is
    built by playing the operations forward, so a helper's own words cannot
    undersell a change."""
    from surface.admin import _load_meta
    from tenancy import page

    meta = _load_meta(TID)
    ops = [
        TREATMENTS,
        {"op": "move_section", "id": "hours", "to": 0},
        {"op": "move_section", "id": "photos", "to": 3},
        {"op": "move_section", "id": "questions", "to": 1},
        {"op": "update_section", "id": "questions", "title": "Ask us", "data": {"items": [{"q": "UPI?", "a": "Yes."}]}},
        {"op": "set_sign", "name_local": "संजीवनी"},
        {"op": "set_actions", "actions": [
            {"type": "book", "questions": [{"label": "Age", "required": True}]},
            {"type": "whatsapp", "label": "Order on WhatsApp", "number": "919876543210"}, {"type": "call"}]},
        {"op": "remove_section", "id": "photos"},
        {"op": "switch_section", "id": "hours", "on": True},
    ]
    page.apply_ops(meta, ops, 0)   # the proposal is one the page accepts
    assert page.describe_ops(meta, ops) == [
        "Add Treatments, with 2 lines",
        "Move Hours and location to the top",
        "Move Photos to the bottom",
        "Move Common questions above Treatments",
        "Common questions: rename to Ask us, now 1 question",
        "Name in your script: संजीवनी",
        "Buttons, in order: Book an appointment, Order on WhatsApp, Call. Before booking, ask: Age",
        "Remove Photos",
        "Show Hours and location",
    ]
    assert _load_meta(TID).get("page") is None   # describing saved nothing


PARKING = [{"q": "Is there parking?", "a": "Two cars in front."}]


def _faqs(c: TestClient) -> list:
    return c.get(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN).json()["faqs"]


def test_a_change_that_leaves_the_questions_out_keeps_them(c):
    """Seen on an owner's phone: the helper sent a change to the questions
    with no questions in it, and Apply emptied every one of them."""
    c.put(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN, json={"faqs": PARKING})
    r = c.post(f"{URL}/ops", headers=ADMIN, json={"version": _page(c)["version"], "ops": [
        {"op": "update_section", "id": "questions", "data": {}},
        {"op": "update_section", "id": "questions", "data": {"items": None}},
    ]})
    assert r.status_code == 200, r.text
    assert _faqs(c) == PARKING
    # Saying so still empties them.
    c.post(f"{URL}/ops", headers=ADMIN, json={"version": _page(c)["version"], "ops": [
        {"op": "update_section", "id": "questions", "data": {"items": []}}]})
    assert _faqs(c) == []


def test_a_proposal_that_changes_nothing_goes_back_to_the_helper(c, monkeypatch):
    c.put(f"/v1/admin/tenants/{TID}/faqs", headers=ADMIN, json={"faqs": PARKING})
    same = {"say": "Done.", "ops": [{"op": "update_section", "id": "questions", "data": {}}]}
    m = _model(monkeypatch, same, same)
    body = _ask(c, "Add that there is parking in front").json()
    assert body["proposal"] is None and "leaves the page as it is" in body["say"]
    assert len(m.seen) == 2 and _faqs(c) == PARKING
