"""Per-tenant agent dispatch — the turn respects installed + enabled agents.

Stub activities, no Gemini. A tenant with installed bundles gets gated:
booking intents need a booking-capable agent, questions need enquiry-generic.
A tenant with an EMPTY agents_dir runs the shipped default chain (backward
compat with pre-marketplace tenants).
"""
from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from temporalio.client import Client
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Worker

from workflows.session import ConversationWorkflow, SessionInput
from workflows.stub_activities import (
    stub_run_microagent, stub_notify_booking, stub_installed_agents,
)

TASK_QUEUE = "plnt-cloud-dispatch-test"


def _clear_caches() -> None:
    from memory import memori_adapter as ma
    from microagents import loader
    from services import orders_store as os_
    from tenancy import factory as tf
    from workflows import bookings_store as bs

    for mod in (ma, tf, bs, os_, loader):
        mod.clear_cache()


def _install(tid: str, slug: str, version: str) -> None:
    """Materialize a real bundle under the tenant's agents_dir (the loader's
    and dispatch's source of truth)."""
    import shutil
    from microagents import SKILLS_DIR
    from tenancy.factory import for_tenant

    dest = for_tenant(tid).agents_dir / f"{slug}@{version}"
    shutil.copytree(SKILLS_DIR / slug, dest, dirs_exist_ok=True)


async def _run_turn(tid: str, message: str) -> list[dict[str, Any]]:
    async with await WorkflowEnvironment.start_local() as env:
        client: Client = env.client
        async with Worker(
            client,
            task_queue=TASK_QUEUE,
            workflows=[ConversationWorkflow],
            activities=[stub_run_microagent, stub_notify_booking, stub_installed_agents],
        ):
            handle = await client.start_workflow(
                ConversationWorkflow.run,
                SessionInput(tenant_id=tid, user_id="u1",
                             session_id=f"s-{uuid.uuid4().hex[:6]}",
                             force_backend="offline"),
                id=f"disp-{uuid.uuid4().hex[:8]}",
                task_queue=TASK_QUEUE,
            )
            await handle.signal("user_message", message)
            replies: list[dict[str, Any]] = []
            for _ in range(100):
                replies = await handle.query("replies_since", 0)
                if any(r["role"] == "say" for r in replies):
                    break
                await asyncio.sleep(0.1)
            await handle.signal("close")
    return replies


@pytest.fixture(autouse=True)
def _home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    _clear_caches()
    yield
    _clear_caches()


async def test_booking_intent_runs_booking_chain_when_installed():
    tid = "resto"
    _install(tid, "booking-restaurant", "0.9.1")
    replies = await _run_turn(tid, "book a table at Joey's tomorrow")
    roles = [r["role"] for r in replies]
    assert "resolve_business" in roles
    assert "check_availability" in roles
    say = next(r for r in replies if r["role"] == "say")
    assert say["content"]["say"]


async def test_question_intent_routes_to_enquiry_when_installed():
    tid = "cafe"
    _install(tid, "enquiry-generic", "0.1.0")
    replies = await _run_turn(tid, "do you have gluten free pizza?")
    cls = next(r for r in replies if r["role"] == "classify_intent")
    assert cls["content"]["kind"] == "question"
    assert any(r["role"] == "enquiry-generic" for r in replies)
    roles = [r["role"] for r in replies]
    assert "resolve_business" not in roles


async def test_booking_intent_not_enabled_reply_when_missing():
    tid = "faq-only"
    _install(tid, "enquiry-generic", "0.1.0")  # installed, but no booking agent
    replies = await _run_turn(tid, "book a table at Joey's tomorrow")
    roles = [r["role"] for r in replies]
    assert "resolve_business" not in roles
    assert "check_availability" not in roles
    say = next(r for r in replies if r["role"] == "say")
    assert "hasn't enabled" in say["content"]["say"]


async def test_question_intent_not_enabled_reply_when_missing():
    tid = "book-only"
    _install(tid, "booking-restaurant", "0.9.1")  # no enquiry agent
    replies = await _run_turn(tid, "do you have gluten free pizza?")
    assert not any(r["role"] == "enquiry-generic" for r in replies)
    say = next(r for r in replies if r["role"] == "say")
    assert "hasn't enabled" in say["content"]["say"]


async def test_empty_agents_dir_runs_default_chain():
    # Pre-marketplace tenant (no installs) is NOT gated — booking chain runs.
    tid = "legacy"
    replies = await _run_turn(tid, "book a table at Joey's tomorrow")
    roles = [r["role"] for r in replies]
    assert "resolve_business" in roles
    assert "check_availability" in roles
