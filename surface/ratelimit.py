"""In-process rate limiting — abuse protection for the API + chat channel.

The guards share one token-bucket implementation:
  * an HTTP middleware capping requests per client IP,
  * `chat_allow()`, which the WebSocket channel calls per inbound chat message.
    It caps one conversation, one caller address across all the conversations
    it opens, and one business's page per day (a ceiling on what its chat can
    cost), and
  * `book_allow()`, a tighter cap per caller address on bookings from a page.

In-process only (a dict of buckets) — fine for a single API instance. A
multi-instance deploy needs a shared store (Redis); the interface stays the
same. Limits are env-tunable; set the rate to 0 to disable a guard entirely.
"""
from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass


@dataclass
class _Bucket:
    tokens: float
    updated: float


class TokenBuckets:
    """Classic token bucket: `rate` tokens refill per `per` seconds, capped at
    `burst`. `allow()` costs one token and returns False when empty."""

    def __init__(self, rate: float, per: float, burst: float):
        self.rate = rate
        self.per = per
        self.burst = burst
        self._buckets: dict[str, _Bucket] = {}
        self._lock = threading.Lock()

    def allow(self, key: str, *, now: float | None = None) -> bool:
        if self.rate <= 0:  # disabled
            return True
        t = now if now is not None else time.monotonic()
        with self._lock:
            b = self._buckets.get(key)
            if b is None:
                self._buckets[key] = _Bucket(tokens=self.burst - 1, updated=t)
                return True
            elapsed = t - b.updated
            b.tokens = min(self.burst, b.tokens + elapsed * (self.rate / self.per))
            b.updated = t
            if b.tokens < 1:
                return False
            b.tokens -= 1
            return True


def _int_env(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


# HTTP: per-IP request cap. Default 240/min with a 60-burst — generous enough
# for the console's 10s polling, tight enough to blunt a scripted flood.
_http_limiter = TokenBuckets(
    rate=_int_env("PLNT_CLOUD_HTTP_RATE", 240), per=60.0,
    burst=_int_env("PLNT_CLOUD_HTTP_BURST", 60),
)

# Chat: per-(tenant,user,session) message cap. Default 30/min, burst 10.
_chat_limiter = TokenBuckets(
    rate=_int_env("PLNT_CLOUD_CHAT_RATE", 30), per=60.0,
    burst=_int_env("PLNT_CLOUD_CHAT_BURST", 10),
)


# The session id is chosen by the caller, so the cap above alone would let one
# machine open a new conversation for every message. These two do not move
# with it: the caller's address, and the business being talked to.
_chat_ip_limiter = TokenBuckets(
    rate=_int_env("PLNT_CLOUD_CHAT_IP_RATE", 60), per=60.0,
    burst=_int_env("PLNT_CLOUD_CHAT_IP_BURST", 20),
)
_chat_day_limiter = TokenBuckets(
    rate=_int_env("PLNT_CLOUD_CHAT_DAILY", 2000), per=86400.0,
    burst=_int_env("PLNT_CLOUD_CHAT_DAILY", 2000),
)

# Bookings from a page: a person books once or twice, a script fills a diary.
_book_limiter = TokenBuckets(
    rate=_int_env("PLNT_CLOUD_BOOK_IP_HOURLY", 10), per=3600.0,
    burst=_int_env("PLNT_CLOUD_BOOK_IP_BURST", 5),
)


def chat_allow(tenant_id: str, user_id: str, session_id: str, client: str = "") -> bool:
    """True when this conversation may send another chat message right now."""
    return (
        _chat_limiter.allow(f"{tenant_id}:{user_id}:{session_id}")
        and (not client or _chat_ip_limiter.allow(client))
        and _chat_day_limiter.allow(tenant_id)
    )


def book_allow(client: str) -> bool:
    """True when this caller address may make another booking right now."""
    return not client or _book_limiter.allow(client)


async def rate_limit_middleware(request, call_next):
    """FastAPI middleware — 429s a client IP that exceeds the HTTP rate. Health
    checks are exempt so liveness probes never trip it."""
    from starlette.responses import JSONResponse

    path = request.url.path
    if path.endswith("/health"):
        return await call_next(request)
    client = request.client.host if request.client else "unknown"
    if not _http_limiter.allow(client):
        return JSONResponse(
            {"error": "rate_limited", "detail": "too many requests — slow down"},
            status_code=429,
        )
    return await call_next(request)
