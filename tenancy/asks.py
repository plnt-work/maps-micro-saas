"""What a shop's helper could not answer, and what the owner says back.

asks.jsonl, one line per event, the same append only pattern as the feed:

    {"kind": "asked", "id", "ts", "session_id", "user_id", "text"}
    {"kind": "reply", "id", "ts", "session_id", "user_id", "text", "ask_id"}

A question waits until a reply names it. Every reply the owner sends reaches
the customer's own chat (surface/reservations.py hands each person only
theirs), and an answer can also go into the page's questions, so the helper
answers it the next time.
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any

from tenancy.notifications import _lock_for


def _path(tenant_id: str) -> Path:
    from tenancy.factory import cloud_home

    p = cloud_home() / "tenants" / tenant_id / "asks.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def events(tenant_id: str) -> list[dict[str, Any]]:
    p = _path(tenant_id)
    if not p.exists():
        return []
    out: list[dict[str, Any]] = []
    for line in p.read_text(encoding="utf-8").splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if isinstance(e, dict):
            out.append(e)
    return out


def _append(tenant_id: str, entry: dict[str, Any]) -> dict[str, Any]:
    with _lock_for(tenant_id):
        if any(e.get("id") == entry["id"] for e in events(tenant_id)):
            return entry
        with _path(tenant_id).open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def ask(tenant_id: str, session_id: str, user_id: str, text: str) -> dict[str, Any]:
    """The helper did not know. The id comes from the session and the words,
    so a retried activity, or the same question twice in one chat, is one."""
    sid = hashlib.sha1(f"{session_id}:{text.strip().lower()}".encode()).hexdigest()[:12]
    return _append(tenant_id, {
        "kind": "asked", "id": f"ask_{sid}", "ts": time.time(),
        "session_id": session_id, "user_id": user_id, "text": text.strip(),
    })


def reply(tenant_id: str, session_id: str, user_id: str, text: str, ask_id: str = "") -> dict[str, Any]:
    ts = time.time()
    rid = hashlib.sha1(f"{session_id}:{ts}:{text}".encode()).hexdigest()[:12]
    return _append(tenant_id, {
        "kind": "reply", "id": f"rep_{rid}", "ts": ts,
        "session_id": session_id, "user_id": user_id, "text": text.strip(), "ask_id": ask_id,
    })


def waiting(tenant_id: str) -> list[dict[str, Any]]:
    """Questions no reply has answered yet, oldest first."""
    evts = events(tenant_id)
    answered = {e.get("ask_id") for e in evts if e.get("kind") == "reply"}
    return [e for e in evts if e.get("kind") == "asked" and e.get("id") not in answered]


def replies_to(tenant_id: str, user_id: str) -> list[dict[str, Any]]:
    """Everything the owner sent this person, oldest first."""
    if not user_id:
        return []
    return [e for e in events(tenant_id) if e.get("kind") == "reply" and e.get("user_id") == user_id]
