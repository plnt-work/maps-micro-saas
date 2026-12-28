"""What the shop's helper cannot answer goes to the owner, and the owner's
answer comes back to that customer's chat (theirs only) and onto the page."""
from __future__ import annotations

import asyncio

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.test_slots import DAY, TID, _install, home  # noqa: F401


def _owner(monkeypatch) -> TestClient:
    from surface.admin_v2 import router

    monkeypatch.setenv("PLNT_CLOUD_ADMIN_TOKEN", "tok")
    app = FastAPI()
    app.include_router(router)
    return TestClient(app, headers={"Authorization": "Bearer tok"})


def _browser(monkeypatch) -> tuple[TestClient, str]:
    """A customer's browser and the chat user id the server gave it."""
    from surface.reservations import router

    monkeypatch.setenv("PLNT_CLOUD_SESSION_SECRET", "test-secret")
    app = FastAPI()
    app.include_router(router)
    c = TestClient(app)
    return c, c.get("/v1/reservations/identity").json()["user_id"]


def _helper_says(monkeypatch, sid: str, user_id: str, question: str, *, grounded: bool) -> None:
    """The customer asks; the helper (the model, stood in for) answers or not."""
    from microagents.agent_loop import LoopResult
    from workflows import activities

    out = {"say": "I have asked the clinic.", "grounded": grounded, "source": "faq" if grounded else "none"}
    monkeypatch.setattr(activities, "run_skill", lambda *a, **k: LoopResult(output=out, steps=1, transcript=[], error=None))
    asyncio.run(activities.run_microagent({
        "tenant_id": TID, "user_id": user_id, "session_id": sid, "role": "enquiry-generic",
        "inputs": {"question": question, "business_profile": {}, "today": DAY},
    }))


def test_a_question_the_helper_cannot_answer_waits_for_the_owner(home, monkeypatch):
    _install("enquiry-generic")
    owner = _owner(monkeypatch)
    meera, meera_id = _browser(monkeypatch)
    stranger, _ = _browser(monkeypatch)

    _helper_says(monkeypatch, "s-meera", meera_id, "What time do you open?", grounded=True)
    assert owner.get(f"/v1/admin/tenants/{TID}/chats").json()["waiting_count"] == 0
    _helper_says(monkeypatch, "s-meera", meera_id, "Is there parking?", grounded=False)
    _helper_says(monkeypatch, "s-meera", meera_id, "Is there parking?", grounded=False)  # a retry is one question

    chats = owner.get(f"/v1/admin/tenants/{TID}/chats").json()
    assert chats["waiting_count"] == 1
    [chat] = [c for c in chats["chats"] if c["session_id"] == "s-meera"]
    assert chat["waiting"]["text"] == "Is there parking?"
    thread = owner.get(f"/v1/admin/tenants/{TID}/sessions/s-meera/transcript").json()
    assert thread["waiting"]["text"] == "Is there parking?"

    r = owner.post(f"/v1/admin/tenants/{TID}/sessions/s-meera/reply", json={"text": "Yes, two cars in front."})
    assert r.status_code == 200 and r.json()["kept"] is True
    chats = owner.get(f"/v1/admin/tenants/{TID}/chats").json()
    assert chats["waiting_count"] == 0
    assert [c["preview"] for c in chats["chats"] if c["session_id"] == "s-meera"] == ["Yes, two cars in front."]
    thread = owner.get(f"/v1/admin/tenants/{TID}/sessions/s-meera/transcript").json()
    assert thread["waiting"] is None and thread["transcript"][-1]["role"] == "owner"
    # The helper keeps it for the next person who asks.
    assert {"q": "Is there parking?", "a": "Yes, two cars in front."} in owner.get(f"/v1/admin/tenants/{TID}/faqs").json()["faqs"]

    # It reaches Meera's chat, and nobody else's.
    assert [x["text"] for x in meera.get(f"/v1/reservations/replies/{TID}").json()["replies"]] == ["Yes, two cars in front."]
    assert stranger.get(f"/v1/reservations/replies/{TID}").json()["replies"] == []
    assert TestClient(meera.app).get(f"/v1/reservations/replies/{TID}").json()["replies"] == []


def test_an_answer_can_stay_off_the_page_and_a_reply_needs_a_chat(home, monkeypatch):
    _install("enquiry-generic")
    owner = _owner(monkeypatch)
    _, meera_id = _browser(monkeypatch)
    _helper_says(monkeypatch, "s-meera", meera_id, "Can I bring my dog?", grounded=False)

    r = owner.post(f"/v1/admin/tenants/{TID}/sessions/s-meera/reply", json={"text": "Not inside, sorry.", "keep": False})
    assert r.json()["kept"] is False and r.json()["answered"]
    assert owner.get(f"/v1/admin/tenants/{TID}/faqs").json()["faqs"] == []
    # A plain reply later answers nothing and keeps nothing.
    r = owner.post(f"/v1/admin/tenants/{TID}/sessions/s-meera/reply", json={"text": "See you at 5."})
    assert (r.json()["answered"], r.json()["kept"]) == (None, False)
    assert owner.post(f"/v1/admin/tenants/{TID}/sessions/s-nobody/reply", json={"text": "Hello"}).status_code == 404
    assert owner.post(f"/v1/admin/tenants/{TID}/sessions/s-meera/reply", json={"text": "   "}).status_code == 422


def test_numbers_say_how_many_questions_the_helper_answered(home, monkeypatch):
    _install("enquiry-generic")
    owner = _owner(monkeypatch)
    _, uid = _browser(monkeypatch)
    for question, grounded in [("When do you open?", True), ("What is the fee?", True), ("Is there parking?", False)]:
        _helper_says(monkeypatch, "s1", uid, question, grounded=grounded)
    asked = owner.get(f"/v1/admin/tenants/{TID}/stats?range=7").json()["questions"]
    assert asked == {"asked": 3, "handed_on": 1, "waiting": 1}

