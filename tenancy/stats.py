"""What customers did on a business's page, counted per day.

A row is a day, a kind of event and a number: how many times the page was
opened, and how many times each of its buttons was pressed. Nobody is
identified and nothing about a visitor is kept.

Per-tenant SQLite, like the bookings ledger. Days are the business's own
calendar days.
"""
from __future__ import annotations

import sqlite3
from pathlib import Path

# view: the page was opened. The rest: that button on the page was pressed.
KINDS = ("view", "book", "ask", "call", "directions", "whatsapp", "link")

_SCHEMA = """
    CREATE TABLE IF NOT EXISTS daily (
        day  TEXT NOT NULL,
        kind TEXT NOT NULL,
        n    INTEGER NOT NULL,
        PRIMARY KEY (day, kind)
    )
"""


def _connect(tenant_id: str) -> sqlite3.Connection:
    from tenancy.factory import cloud_home

    path: Path = cloud_home() / "tenants" / tenant_id / "stats.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    cx = sqlite3.connect(str(path), isolation_level=None)
    cx.execute("PRAGMA journal_mode=WAL")
    cx.execute(_SCHEMA)
    return cx


def count(tenant_id: str, kind: str, day: str | None = None) -> None:
    """Add one to today's count of `kind`. One statement, so two requests at
    the same moment both land."""
    from tenancy import clock

    if kind not in KINDS:
        raise ValueError(f"unknown kind {kind!r}")
    cx = _connect(tenant_id)
    try:
        cx.execute(
            "INSERT INTO daily (day, kind, n) VALUES (?, ?, 1) "
            "ON CONFLICT(day, kind) DO UPDATE SET n = n + 1",
            (day or clock.now(tenant_id).date().isoformat(), kind),
        )
    finally:
        cx.close()


def daily(tenant_id: str, since: str) -> dict[str, dict[str, int]]:
    """day -> {kind: count} for every day from `since` (YYYY-MM-DD) on."""
    cx = _connect(tenant_id)
    try:
        rows = cx.execute("SELECT day, kind, n FROM daily WHERE day >= ?", (since,)).fetchall()
    finally:
        cx.close()
    out: dict[str, dict[str, int]] = {}
    for day, kind, n in rows:
        out.setdefault(str(day), {})[str(kind)] = int(n)
    return out
