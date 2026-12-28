"""Web WebSocket channel — slice 1's only inbound surface.

Endpoint: GET /v1/ws/{tenant_id}/{session_id}?user_id=<id>

Per the design, tenant identification is URL-prefixed. On connect we either
start a new ConversationWorkflow or attach to an existing one for the
(tenant, user, session) triple. Inbound messages are sent as `user_message`
signals; outbound replies are surfaced by polling the Workflow's
`replies_since` query.

Polling is correct for slice 1 — Temporal doesn't push from Workflow to
client natively. Slice 3 introduces a per-tenant Redis (or in-process)
pubsub that the WS subscribes to; Activities then publish replies. The
Workflow query stays as the durable source of truth either way.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import uuid
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from temporalio.client import Client, WorkflowHandle
from temporalio.exceptions import WorkflowAlreadyStartedError
from temporalio.service import RPCError, RPCStatusCode

from workflows.session import SessionInput, ConversationWorkflow


log = logging.getLogger("plnt_cloud.channels.web_ws")
router = APIRouter()


TASK_QUEUE = os.environ.get("PLNT_CLOUD_TASK_QUEUE", "plnt-cloud-default")
TEMPORAL_ADDR = os.environ.get("TEMPORAL_ADDRESS", "localhost:7233")
TEMPORAL_NS = os.environ.get("TEMPORAL_NAMESPACE", "default")
POLL_INTERVAL_S = float(os.environ.get("PLNT_CLOUD_WS_POLL_S", "0.25"))


_client: Client | None = None


async def get_client() -> Client:
    """Lazy, process-wide Temporal client."""
    global _client
    if _client is None:
        _client = await Client.connect(TEMPORAL_ADDR, namespace=TEMPORAL_NS)
    return _client


def _workflow_id(tenant_id: str, user_id: str, session_id: str) -> str:
    return f"session:{tenant_id}:{user_id}:{session_id}"


async def _start_or_attach_session(
    client: Client, wf_id: str, inp: SessionInput,
) -> WorkflowHandle:
    """Start a new ConversationWorkflow or attach to an in-flight one.

    Workflow IDs are deterministic per (tenant, user, session); when the user
    reconnects to the same session we want the same long-lived Workflow, not
    a duplicate. start_workflow raises ALREADY_EXISTS on conflict — we catch
    that and return a handle to the existing run.
    """
    try:
        return await client.start_workflow(
            ConversationWorkflow.run,
            inp,
            id=wf_id,
            task_queue=TASK_QUEUE,
        )
    except WorkflowAlreadyStartedError:
        # Same (tenant, user, session) reconnecting → resume the existing run.
        return client.get_workflow_handle(wf_id)
    except RPCError as e:
        if e.status == RPCStatusCode.ALREADY_EXISTS:
            return client.get_workflow_handle(wf_id)
        raise


_SLOT_RE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")


def _booking_request(tenant_id: str, ctrl: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """A `book` frame turned into what the workflow books from, or the reason
    it cannot be: (request, problem). The customer's answers are checked here
    against the questions the owner put on the page, and become the booking's
    notes; nothing the client names as a question is taken on trust."""
    from surface.admin import _load_meta
    from tenancy import page

    slot = str(ctrl.get("slot") or "")
    if not _SLOT_RE.fullmatch(slot):
        return {}, "pick a time first"
    meta = _load_meta(tenant_id)
    if meta is None:
        return {}, "this business is not here any more"
    try:
        notes = page.booking_notes(meta, ctrl.get("service"), ctrl.get("answers"))
        phone = page.booking_phone(ctrl.get("phone"))
    except page.PageError as e:
        return {}, str(e)
    agent = str(ctrl.get("agent") or "")[:64]
    req: dict[str, Any] = {
        "slot": slot,
        "agent": agent,
        "name": " ".join(str(ctrl.get("name") or "").split())[:80],
        "phone": phone,
        "notes": notes,
    }
    service = ctrl.get("service")
    if isinstance(service, str) and service.strip():
        req["service"] = " ".join(service.split())[:80]
    if "party_size" in ctrl:
        party, problem = _party(tenant_id, agent, ctrl["party_size"])
        if problem:
            return {}, problem
        req["party_size"] = party
    return req, ""


def _party(tenant_id: str, agent: str, value: Any) -> tuple[int, str]:
    """How many people a booking is for, held to what the business's booking
    agent takes: (people, problem)."""
    from workflows.activities import agent_config, booking_slugs, party_range

    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        return 0, "say how many people the booking is for"
    slugs = booking_slugs(tenant_id)
    slug = agent if agent in slugs else (slugs[0] if slugs else "")
    allowed = party_range(slug, agent_config(tenant_id, slug)) if slug else None
    if allowed is None:
        return value, ""
    lo, hi = allowed
    if not lo <= value <= hi:
        return 0, f"this place takes bookings for {lo} to {hi} people"
    return value, ""


@router.websocket("/v1/ws/{tenant_id}/{session_id}")
async def ws_handler(
    ws: WebSocket,
    tenant_id: str,
    session_id: str,
    user_id: str = Query(default=""),
    force_backend: str = Query(default=""),
    key: str = Query(default=""),
    contact: str = Query(default=""),
) -> None:
    """One WebSocket connection per browser tab.

    Who may connect: anyone, to a business that exists (the public page
    opens this with no key). See `verify_tenant_key` for the stricter mode.

    The Workflow's lifetime is the SESSION (not the connection) — a user
    can reconnect and resume the same conversation. We use deterministic
    Workflow IDs derived from (tenant, user, session) so re-attach is a
    no-op when the Workflow is already running.
    """
    # ── auth ──
    from surface.admin import verify_tenant_key
    if not verify_tenant_key(tenant_id, key):
        # WS close code 1008 = policy violation.
        await ws.close(code=1008, reason="invalid or missing tenant api key")
        log.warning("ws auth failed tenant=%s session=%s", tenant_id, session_id)
        return

    if not user_id:
        # Anonymous slice-1 path: derive a stable per-session user id.
        user_id = f"anon-{session_id}"
    # Which model backend answers is the server's choice; a caller picks it
    # only on a developer's own machine.
    from surface.admin import dev_open
    if not dev_open():
        force_backend = ""
    client_addr = ws.client.host if ws.client else ""

    await ws.accept()
    log.info("ws connected tenant=%s user=%s session=%s", tenant_id, user_id, session_id)

    from tenancy import clock

    client = await get_client()
    wf_id = _workflow_id(tenant_id, user_id, session_id)

    handle = await _start_or_attach_session(
        client, wf_id,
        SessionInput(
            tenant_id=tenant_id,
            user_id=user_id,
            session_id=session_id,
            user_contact=contact,
            force_backend=force_backend or None,
            tz_offset_minutes=clock.offset_minutes(tenant_id),
        ),
    )
    # A contact supplied on (re)connect seeds the booking identity even for a
    # workflow that's already running (attach doesn't re-apply SessionInput).
    if contact and "@" in contact:
        await handle.signal("set_contact", contact)

    await ws.send_json({"event": "session_started", "workflow_id": wf_id})

    stop = asyncio.Event()

    async def inbound() -> None:
        """Forward client messages → workflow signals."""
        from surface.ratelimit import book_allow, chat_allow

        try:
            while not stop.is_set():
                msg = await ws.receive_text()
                if not msg:
                    continue
                # Control frames (JSON) — currently only set_contact, which
                # carries the customer's email captured at booking time.
                if msg.startswith("{"):
                    import json as _json
                    try:
                        ctrl = _json.loads(msg)
                    except ValueError:
                        ctrl = None
                    if isinstance(ctrl, dict) and ctrl.get("type") == "set_contact":
                        email = str(ctrl.get("email") or "")
                        if "@" in email:
                            await handle.signal("set_contact", email)
                        continue
                    # A booking from the business page's form.
                    if isinstance(ctrl, dict) and ctrl.get("type") == "book":
                        req, problem = _booking_request(tenant_id, ctrl)
                        if not problem and not (
                            chat_allow(tenant_id, user_id, session_id, client_addr)
                            and book_allow(client_addr)
                        ):
                            problem = "slow down, too many requests"
                        if problem:
                            await ws.send_json({"event": "error", "where": "book", "detail": problem})
                        else:
                            await handle.signal("book", req)
                        continue
                # Per-connection flood guard — a client can't spam the agent loop.
                if not chat_allow(tenant_id, user_id, session_id, client_addr):
                    await ws.send_json({"event": "rate_limited",
                                        "detail": "slow down — too many messages"})
                    continue
                # Cap message size so a giant payload can't blow up the prompt.
                if len(msg) > 4000:
                    await ws.send_json({"event": "error", "where": "inbound",
                                        "detail": "message too long"})
                    continue
                await handle.signal("user_message", msg)
                await ws.send_json({"event": "ack", "received_chars": len(msg)})
        except WebSocketDisconnect:
            stop.set()
        except Exception as e:  # noqa: BLE001
            log.exception("inbound loop error")
            stop.set()
            try:
                await ws.send_json({"event": "error", "where": "inbound", "detail": str(e)})
            except Exception:
                pass

    async def outbound() -> None:
        """Poll workflow.replies_since → forward over WS."""
        last_seq = 0
        try:
            while not stop.is_set():
                try:
                    replies: list[dict[str, Any]] = await handle.query(
                        "replies_since", last_seq,
                    )
                except Exception as e:  # noqa: BLE001
                    log.warning("query failed: %s", e)
                    await asyncio.sleep(POLL_INTERVAL_S * 2)
                    continue
                for r in replies:
                    await ws.send_json({
                        "event": "reply",
                        "seq": r["seq"],
                        "role": r["role"],
                        "content": r["content"],
                    })
                    if int(r["seq"]) > last_seq:
                        last_seq = int(r["seq"])
                await asyncio.sleep(POLL_INTERVAL_S)
        except WebSocketDisconnect:
            stop.set()
        except Exception as e:  # noqa: BLE001
            log.exception("outbound loop error")
            stop.set()
            try:
                await ws.send_json({"event": "error", "where": "outbound", "detail": str(e)})
            except Exception:
                pass

    inb = asyncio.create_task(inbound())
    out = asyncio.create_task(outbound())
    try:
        await stop.wait()
    finally:
        for t in (inb, out):
            if not t.done():
                t.cancel()
        try:
            await ws.close()
        except Exception:
            pass
        log.info("ws closed tenant=%s user=%s session=%s last_seq=N/A",
                 tenant_id, user_id, session_id)
