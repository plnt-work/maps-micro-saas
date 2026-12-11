"""When the model cannot answer: the customer is told so, and the merchant
gets one alert an hour."""
from __future__ import annotations

import asyncio
import uuid
from typing import Any

from temporalio import activity

TASK_QUEUE = "test-agent-unavailable"
BUSINESS = {"name": "Bakasur", "phone": "+91 22 1234"}


@activity.defn(name="run_microagent")
async def _model_down(req: dict[str, Any]) -> dict[str, Any]:
    """Every agent call fails the way a rejected model key does."""
    return {"role": req["role"], "output": {}, "steps": 0,
            "error": "Gemini call failed: HTTP 403"}


@activity.defn(name="installed_agents")
async def _installed(req: dict[str, Any]) -> dict[str, Any]:
    return {"slugs": ["booking-restaurant", "enquiry-generic"]}


@activity.defn(name="tenant_business")
async def _business(req: dict[str, Any]) -> dict[str, Any]:
    return {"business": dict(BUSINESS)}


async def test_customer_is_told_when_the_model_gives_nothing_back(tmp_path, monkeypatch):
    """With the model down, a request for a table got the welcome line back
    ("Welcome to Bakasur, want to book a table?"), on every message."""
    from temporalio.testing import WorkflowEnvironment
    from temporalio.worker import Worker

    from workflows.session import ConversationWorkflow, SessionInput

    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    say = None
    async with await WorkflowEnvironment.start_local() as env:
        async with Worker(
            env.client, task_queue=TASK_QUEUE, workflows=[ConversationWorkflow],
            activities=[_model_down, _installed, _business],
        ):
            handle = await env.client.start_workflow(
                ConversationWorkflow.run,
                SessionInput(tenant_id="bakasur", user_id="alice",
                             session_id=f"s-{uuid.uuid4().hex[:6]}"),
                id=f"test-{uuid.uuid4().hex[:8]}", task_queue=TASK_QUEUE,
            )
            await handle.signal("user_message", "table for 4 tomorrow at 8pm")
            for _ in range(150):
                replies = await handle.query("replies_since", 0)
                say = next((r["content"]["say"] for r in replies if r["role"] == "say"), None)
                if say:
                    break
                await asyncio.sleep(0.1)
            await handle.signal("close")

    assert say is not None
    assert "can't answer right now" in say and BUSINESS["phone"] in say
    assert "Welcome" not in say


def test_fallback_says_unavailable_only_when_there_is_nothing_real_to_show():
    from workflows.session import _fallback_reply, _unavailable_say

    msg = _unavailable_say(BUSINESS)
    # The reply agent failed on a turn with nothing behind it: the truth.
    say, action = _fallback_reply(
        [{"role": "classify_intent", "output": {"kind": "smalltalk"}}], None,
        "Bakasur", unavailable=msg,
    )
    assert say == msg and action is None
    # It failed after real slots were found: the slots still reach the customer.
    slots = ["2099-01-01T20:00:00"]
    say, action = _fallback_reply(
        [{"role": "check_availability", "output": {"slots": slots}}],
        {"business_name": "Bakasur", "slots": slots}, "Bakasur", unavailable=msg,
    )
    assert action is not None and action["kind"] == "offer_slots"
    # No phone on file: no dangling "or call".
    assert "call" not in _unavailable_say({"name": "Bakasur"})


def test_merchant_gets_one_alert_an_hour(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    from tenancy import factory as tf
    from tenancy import notifications as nt
    from workflows import activities as act

    tf.clear_cache()
    act._alert_agent_failure("t1", "classify_intent")
    act._alert_agent_failure("t1", "synthesize_response")
    assert [e["kind"] for e in nt.list_notifications("t1")] == ["agent_error"]

    # Past the window, the next failure is reported again.
    monkeypatch.setattr(act, "_AGENT_ALERT_EVERY", 0.0)
    act._alert_agent_failure("t1", "classify_intent")
    assert len(nt.list_notifications("t1")) == 2
    tf.clear_cache()
