"""A business's own clock.

Booking times are kept as the wall clock time at the business
("2026-12-11T10:30:00"), with no zone. This is where they meet real time:
which zone a business is in, what its date and time are now, and the instant
one of its booking times stands for.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

# The zone of a business that has none on file.
DEFAULT_TZ = "Asia/Kolkata"


def _utcnow() -> datetime:
    """The present instant. Its own function so a test can set the time."""
    return datetime.now(timezone.utc)


def valid_tz(name: Any) -> bool:
    """Whether `name` is a zone this machine knows ("Asia/Kolkata")."""
    if not isinstance(name, str) or not name:
        return False
    try:
        ZoneInfo(name)
    except (KeyError, ValueError, OSError):
        return False
    return True


def zone_of(meta: dict[str, Any] | None) -> ZoneInfo:
    biz = (meta or {}).get("business")
    name = biz.get("tz") if isinstance(biz, dict) else None
    return ZoneInfo(name if valid_tz(name) else DEFAULT_TZ)


def zone(tenant_id: str) -> ZoneInfo:
    from surface.admin import _load_meta

    return zone_of(_load_meta(tenant_id))


def now(tenant_id: str) -> datetime:
    """The business's wall clock now, with no zone, to set beside its booking
    times."""
    return _utcnow().astimezone(zone(tenant_id)).replace(tzinfo=None)


def now_iso(tenant_id: str) -> str:
    """`now` in the form booking times are kept in."""
    return now(tenant_id).isoformat(timespec="seconds")


def instant(tenant_id: str, slot: str) -> datetime | None:
    """The instant a booking time stands for, or None when it is not a time.
    A time that names its own zone keeps it."""
    try:
        dt = datetime.fromisoformat(slot.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=zone(tenant_id))


def offset_minutes(tenant_id: str) -> int:
    """How far the business's clock is ahead of UTC right now, in minutes."""
    offset = _utcnow().astimezone(zone(tenant_id)).utcoffset()
    return int(offset.total_seconds() // 60) if offset else 0
