"""A booking made on the business page's form: no model reads or writes
anything, the customer's answers reach the business, and a time that filled
up in the meantime is refused."""
from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any

import pytest
from temporalio import activity

TASK_QUEUE = "test-book-from-page"
TID = "sanjeevani"
DAY = "2099-01-05"        # a Monday
T10 = f"{DAY}T10:00:00"
MODEL_CALLS: list[str] = []


@activity.defn(name="run_microagent")
async def _no_model(req: dict[str, Any]) -> dict[str, Any]:
    """The model is down. Anything that reaches for it is recorded."""
    MODEL_CALLS.append(str(req.get("role")))
    return {"role": req.get("role"), "output": {}, "steps": 0, "error": "Gemini call failed: HTTP 403"}


@pytest.fixture()
def home(tmp_path, monkeypatch):
    import shutil
    from microagents import SKILLS_DIR, loader
    from tenancy import factory as tf
    from workflows import bookings_store as bs

    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    for m in (tf, loader, bs):
        m.clear_cache()
    MODEL_CALLS.clear()

    from surface.admin import provision_tenant_record
    day = lambda d, h: {"day": d, "hour": h, "minute": 0}  # noqa: E731
    provision_tenant_record(TID, display_name=TID, extra={"business": {
        "name": "Sanjeevani", "category": "clinic", "phone": "+91 20 5550 0142",
        "hours": {"periods": [{"open": day(1, 10), "close": day(1, 13)}]},
    }})
    dest = tf.for_tenant(TID).agents_dir / "intake-clinic@0.1.0"
    shutil.copytree(SKILLS_DIR / "intake-clinic", dest)
    (dest / "config.json").write_text(json.dumps({}), encoding="utf-8")
    loader.clear_cache()
    yield tmp_path
    for m in (tf, loader, bs):
        m.clear_cache()


async def _book(env, user: str, req: dict[str, Any]) -> dict[str, Any]:
    """Send one `book` signal on a fresh session and return its reply."""
    from workflows.session import ConversationWorkflow, SessionInput

    handle = await env.client.start_workflow(
        ConversationWorkflow.run,
        SessionInput(tenant_id=TID, user_id=user, session_id=f"s-{uuid.uuid4().hex[:6]}"),
        id=f"test-{uuid.uuid4().hex[:8]}", task_queue=TASK_QUEUE,
    )
    await handle.signal("book", req)
    for _ in range(150):
        replies = await handle.query("replies_since", 0)
        say = next((r["content"] for r in replies if r["role"] == "say"), None)
        if say:
            await handle.signal("close")
            return say
        await asyncio.sleep(0.1)
    raise AssertionError("no reply to the booking")


async def test_the_page_books_with_the_model_down_and_refuses_a_taken_time(home):
    """Before: every booking went through a model call that wrote the ledger,
    so a rejected model key meant nobody could book at all."""
    from temporalio.testing import WorkflowEnvironment
    from temporalio.worker import Worker
    from workflows.activities import (
        collect_deposit, create_booking, installed_agents, notify_booking,
        real_availability, send_confirmation, send_reminder, tenant_business,
    )
    from workflows.bookings_store import bookings_for
    from workflows.session import ConversationWorkflow

    async with await WorkflowEnvironment.start_local() as env:
        async with Worker(
            env.client, task_queue=TASK_QUEUE, workflows=[ConversationWorkflow],
            activities=[_no_model, create_booking, real_availability, installed_agents,
                        tenant_business, notify_booking, collect_deposit,
                        send_confirmation, send_reminder],
        ):
            said = await _book(env, "web-asha", {
                "slot": T10, "agent": "intake-clinic", "name": "Asha Kulkarni",
                "phone": "9876543210", "notes": "Age: 42\nWhat is the problem?: knee pain",
                "party_size": 3,
            })
            assert said["action"]["kind"] == "booking_confirmed", said
            assert said["action"]["slot"] == T10

            rows, total = bookings_for(TID).list_all()
            assert total == 1
            b = rows[0]
            assert b.booking_id == said["action"]["booking_id"] and b.status == "confirmed"
            assert b.user_contact == "web-asha"          # so "Your bookings" finds it
            assert b.customer_name == "Asha Kulkarni"
            assert b.customer_phone == "9876543210"      # the number the business rings
            assert b.notes == "Age: 42\nWhat is the problem?: knee pain"
            assert b.vertical == "clinic"
            assert b.party_size == 3                     # the people the customer picked

            # Someone else had the same free 10:00 on their screen.
            said = await _book(env, "web-ravi", {"slot": T10, "agent": "intake-clinic"})
            assert said["action"]["kind"] == "booking_failed"
            assert "just been taken" in said["action"]["reason"]
            assert bookings_for(TID).list_all()[1] == 1

            # A time the clinic does not have at all is refused the same way.
            said = await _book(env, "web-ravi", {"slot": f"{DAY}T03:00:00"})
            assert said["action"]["kind"] == "booking_failed"
            assert bookings_for(TID).list_all()[1] == 1

    assert MODEL_CALLS == []


@activity.defn(name="real_availability")
async def _stale_view(req: dict[str, Any]) -> dict[str, Any]:
    """What a second customer's check sees when it runs a moment before the
    first customer's booking lands: the time still looks free."""
    return {"slots": [T10], "configured": True, "deposit_cents": 0,
            "reminder_minutes": 0, "confirm_customer": False}


async def test_two_bookings_that_both_passed_the_check(home):
    """Both customers' checks saw 10:00 free. The ledger lets one in; the
    other must be told the time went, not "unknown error", and gets no row."""
    from temporalio.testing import WorkflowEnvironment
    from temporalio.worker import Worker
    from microagents.tools.bookings import _bookings_upsert
    from tenancy.context import TenantContext
    from workflows.activities import (
        collect_deposit, create_booking, installed_agents, notify_booking,
        send_confirmation, send_reminder, tenant_business,
    )
    from workflows.bookings_store import bookings_for
    from workflows.session import ConversationWorkflow

    first = _bookings_upsert(TenantContext(TID, "web-asha", "s1"), idempotency_key="asha",
                             business_id="b", slot=T10, user_contact="web-asha")
    assert first["status"] == "confirmed"

    async with await WorkflowEnvironment.start_local() as env:
        async with Worker(
            env.client, task_queue=TASK_QUEUE, workflows=[ConversationWorkflow],
            activities=[_no_model, _stale_view, create_booking, installed_agents,
                        tenant_business, notify_booking, collect_deposit,
                        send_confirmation, send_reminder],
        ):
            said = await _book(env, "web-ravi", {"slot": T10, "agent": "intake-clinic"})

    assert said["action"] == {"kind": "booking_failed",
                              "reason": "that time has just been taken, please pick another"}
    assert bookings_for(TID).list_all()[1] == 1
    assert MODEL_CALLS == []


def test_a_book_frame_is_checked_against_the_owners_questions(home):
    """The frame comes from a browser. The questions and which of them must
    be answered are the owner's, read from the page, never taken from the frame."""
    from channels.web_ws import _booking_request
    from surface.admin import _load_meta, _save_meta
    from tenancy import page

    meta = page.apply_ops(_load_meta(TID), [{"op": "set_actions", "actions": [{"type": "book", "questions": [
        {"label": "Age", "required": True}, {"label": "First visit?", "required": False}]}]}], 0)
    _save_meta(TID, meta)

    req, problem = _booking_request(TID, {
        "type": "book", "slot": T10, "agent": "intake-clinic", "name": "  Asha   Kulkarni ",
        "service": "Knee pain therapy", "phone": " 98765 43210 ",
        "answers": [{"label": "Age", "answer": " 42 "}, {"label": "Is admin?", "answer": "yes"}],
    })
    assert problem == ""
    assert req == {"slot": T10, "agent": "intake-clinic", "name": "Asha Kulkarni",
                   "phone": "9876543210", "notes": "For: Knee pain therapy\nAge: 42",
                   "service": "Knee pain therapy"}

    assert _booking_request(TID, {"slot": T10, "answers": [{"label": "First visit?", "answer": "Yes"}]}) \
        == ({}, "Please answer: Age")
    assert _booking_request(TID, {"slot": "tomorrow 10ish"})[1] == "pick a time first"
    assert _booking_request(TID, {"slot": T10, "answers": "Age: 42"})[1] == "Please answer: Age"
    assert _booking_request("no-such-tenant", {"slot": T10})[1] != ""
    # An answer is one line of the notes, cut to a sane length.
    long = _booking_request(TID, {"slot": T10, "phone": "9876543210",
                                  "answers": [{"label": "Age", "answer": "4\n2 " + "x" * 900}]})[0]
    assert long["notes"].startswith("Age: 4 2 x") and len(long["notes"]) <= len("Age: ") + 300


def test_a_booking_from_the_page_comes_with_a_number_to_ring(home):
    """The business had only an email for a customer. In a shop that rings or
    messages people, that is no way to reach them."""
    from channels.web_ws import _booking_request

    def asked(phone) -> tuple[str, str]:
        req, problem = _booking_request(TID, {"slot": T10, "phone": phone})
        return req.get("phone", ""), problem

    refused = "Please give a phone number the business can reach you on"
    assert asked("+91 98765-43210") == ("+919876543210", "")
    assert asked("(020) 2543 1234") == ("02025431234", "")
    assert asked("0091 98765 43210") == ("00919876543210", "")
    for not_a_number in (None, "", "call me", "12345", "9" * 16, "98765x43210", 9876543210):
        assert asked(not_a_number) == ("", refused), not_a_number
    # With India's code, ten digits follow it: one short, one too many, and
    # a city code's 0 kept after +91 would never ring or reach WhatsApp.
    for wrong in ("+91896434554", "+91 98765 432101", "+91 020 2543 1234", "0091 98765 4321"):
        assert asked(wrong) == ("", refused), wrong


def test_a_booking_is_for_as_many_people_as_the_place_takes(home):
    """The page's booking screen had no way to say how many people were
    coming, so every booking reached the business as one of unknown size."""
    from channels.web_ws import _booking_request

    def people(n) -> tuple[int, str]:
        req, problem = _booking_request(TID, {"slot": T10, "phone": "9876543210", "party_size": n})
        return req.get("party_size", 0), problem

    assert people(3) == (3, "")
    # The clinic's agent has no range of its own: one to eight, as for a table.
    assert people(9) == (0, "this place takes bookings for 1 to 8 people")
    for not_people in (0, -2, "4", 2.5, True, None):
        assert people(not_people) == (0, "say how many people the booking is for"), not_people
    # A frame that does not name the people still books, as before.
    assert "party_size" not in _booking_request(TID, {"slot": T10, "phone": "9876543210"})[0]
