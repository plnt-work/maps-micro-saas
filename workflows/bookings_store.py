"""Per-tenant booking + idempotency-key store (SQLite).

Two roles:
  1. **Idempotency** — `create_booking` Activity may be retried by Temporal.
     The store maps `idempotency_key` → `booking_id` so a retry sees the
     same booking instead of creating a duplicate.
  2. **Lifecycle ledger** — track booking status so `cancel_booking` (the
     saga compensation step) can recognise already-cancelled bookings and
     return a no-op.

Backend mirrors the Memori adapter: SQLite per tenant in dev, easy to swap
for Postgres in prod. Same `cloud_home()` root.
"""
from __future__ import annotations

import sqlite3
import threading
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


_SCHEMA = """
    CREATE TABLE IF NOT EXISTS bookings (
        booking_id        TEXT PRIMARY KEY,
        idempotency_key   TEXT NOT NULL UNIQUE,
        business_id       TEXT NOT NULL,
        slot              TEXT NOT NULL,
        user_contact      TEXT,
        status            TEXT NOT NULL,    -- confirmed | pending_payment | cancelled | no_show
        created_at        REAL NOT NULL,
        cancelled_at      REAL,
        cancel_reason     TEXT,
        -- Fidelity: what the merchant needs to actually honour the booking.
        party_size        INTEGER,
        customer_name     TEXT,
        customer_email    TEXT,
        customer_phone    TEXT,
        notes             TEXT,
        vertical          TEXT,
        -- Deposit / no-show protection (Stripe).
        deposit_cents     INTEGER,
        currency          TEXT,
        payment_intent_id TEXT,
        payment_status    TEXT,     -- none | requires_payment | paid | refunded | failed
        -- Reminder/confirmation policy carried so the settle path (deposit
        -- bookings) can act on it after payment.
        reminder_minutes  INTEGER,
        confirm_customer  INTEGER,
        business_name     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bookings_idem ON bookings(idempotency_key);
"""

# Columns added after the original schema — ALTERed into pre-existing DBs.
_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("party_size", "INTEGER"),
    ("customer_name", "TEXT"),
    ("notes", "TEXT"),
    ("vertical", "TEXT"),
    ("deposit_cents", "INTEGER"),
    ("currency", "TEXT"),
    ("payment_intent_id", "TEXT"),
    ("payment_status", "TEXT"),
    ("customer_email", "TEXT"),
    ("reminder_minutes", "INTEGER"),
    ("confirm_customer", "INTEGER"),
    ("business_name", "TEXT"),
    ("customer_phone", "TEXT"),
    ("came_at", "REAL"),
)


# A booking that is waiting for its deposit holds its slot for this long.
# After that an abandoned payment stops blocking the slot for everyone else.
HOLD_SECONDS = 15 * 60

# Counts toward a slot's capacity: confirmed, or still inside its payment hold.
_HOLDS_SLOT = "(status = 'confirmed' OR (status = 'pending_payment' AND created_at > ?))"


class SlotFull(Exception):
    """The slot already holds as many bookings as it can take."""


@dataclass(frozen=True)
class Booking:
    booking_id: str
    idempotency_key: str
    business_id: str
    slot: str
    user_contact: str
    status: str
    created_at: float
    cancelled_at: float | None
    cancel_reason: str | None
    party_size: int | None = None
    customer_name: str | None = None
    customer_email: str | None = None
    notes: str | None = None
    vertical: str | None = None
    deposit_cents: int | None = None
    currency: str | None = None
    payment_intent_id: str | None = None
    payment_status: str | None = None
    reminder_minutes: int | None = None
    confirm_customer: int | None = None
    business_name: str | None = None
    customer_phone: str | None = None
    # When the business marked that the customer came; None until then.
    came_at: float | None = None


class BookingsStore:
    """SQLite-backed booking ledger for one tenant."""

    def __init__(self, db_path: Path):
        self._path = db_path
        self._lock = threading.Lock()
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as cx:
            cx.executescript(_SCHEMA)
            self._migrate(cx)

    def _migrate(self, cx: sqlite3.Connection) -> None:
        """Add fidelity columns to a DB created before they existed."""
        have = {str(r["name"]) for r in cx.execute("PRAGMA table_info(bookings)").fetchall()}
        for col, coltype in _MIGRATIONS:
            if col not in have:
                cx.execute(f"ALTER TABLE bookings ADD COLUMN {col} {coltype}")

    def _connect(self) -> sqlite3.Connection:
        cx = sqlite3.connect(str(self._path), check_same_thread=False, isolation_level=None)
        cx.execute("PRAGMA journal_mode=WAL")
        cx.execute("PRAGMA synchronous=NORMAL")
        cx.row_factory = sqlite3.Row
        return cx

    # ------------------------------------------------------ create

    def upsert_confirmed(
        self,
        *,
        idempotency_key: str,
        booking_id: str,
        business_id: str,
        slot: str,
        user_contact: str,
        party_size: int | None = None,
        customer_name: str | None = None,
        customer_email: str | None = None,
        customer_phone: str | None = None,
        notes: str | None = None,
        vertical: str | None = None,
        status: str = "confirmed",
        deposit_cents: int | None = None,
        currency: str | None = None,
        payment_intent_id: str | None = None,
        payment_status: str | None = None,
        capacity: int | None = None,
    ) -> tuple[str, bool]:
        """Insert a booking, OR return the existing one if the idempotency_key
        was already seen. `status` defaults to 'confirmed'; a deposit flow
        inserts 'pending_payment' and settles it later via `set_payment`.

        `capacity` is how many bookings this slot can take. When given, a slot
        that already holds that many raises `SlotFull`. The count and the
        insert happen under one lock, so two customers taking the last place
        at the same moment cannot both get it. A retry of a booking that is
        already in is never refused.

        Returns (booking_id, was_inserted).
        """
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT booking_id FROM bookings WHERE idempotency_key = ?",
                (idempotency_key,),
            ).fetchone()
            if row:
                return str(row["booking_id"]), False
            if capacity is not None:
                held = int(cx.execute(
                    f"SELECT COUNT(*) AS n FROM bookings WHERE slot = ? AND {_HOLDS_SLOT}",
                    (slot, time.time() - HOLD_SECONDS),
                ).fetchone()["n"])
                if held >= capacity:
                    raise SlotFull(slot)
            cx.execute(
                "INSERT INTO bookings "
                "(booking_id, idempotency_key, business_id, slot, user_contact, status, "
                " created_at, party_size, customer_name, customer_email, notes, vertical, "
                " deposit_cents, currency, payment_intent_id, payment_status, customer_phone) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (booking_id, idempotency_key, business_id, slot, user_contact, status,
                 time.time(), party_size, customer_name, customer_email, notes, vertical,
                 deposit_cents, currency, payment_intent_id, payment_status, customer_phone),
            )
            return booking_id, True

    def attach_deposit(
        self, booking_id: str, *, payment_intent_id: str, deposit_cents: int,
        currency: str,
    ) -> str:
        """Record a created deposit PaymentIntent on a booking and mark it
        awaiting payment. Returns 'updated' or 'not_found'."""
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT booking_id FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            cx.execute(
                "UPDATE bookings SET payment_intent_id = ?, deposit_cents = ?, "
                "currency = ?, payment_status = 'requires_payment', "
                "status = 'pending_payment' WHERE booking_id = ?",
                (payment_intent_id, int(deposit_cents), currency, booking_id),
            )
            return "updated"

    def set_reminder_policy(
        self, booking_id: str, *, reminder_minutes: int, confirm_customer: bool,
        business_name: str,
    ) -> str:
        """Record the reminder/confirmation policy on a booking so the deposit
        settle path can act on it after payment. Returns 'updated'/'not_found'."""
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT booking_id FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            cx.execute(
                "UPDATE bookings SET reminder_minutes = ?, confirm_customer = ?, "
                "business_name = ? WHERE booking_id = ?",
                (int(reminder_minutes), 1 if confirm_customer else 0,
                 business_name, booking_id),
            )
            return "updated"

    def set_payment(
        self, booking_id: str, *, payment_status: str, status: str | None = None,
    ) -> str:
        """Update a booking's payment_status (and optionally its lifecycle
        status, e.g. pending_payment → confirmed on deposit settle). Returns
        'updated' or 'not_found'. Idempotent."""
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT booking_id FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            if status is not None:
                cx.execute(
                    "UPDATE bookings SET payment_status = ?, status = ? WHERE booking_id = ?",
                    (payment_status, status, booking_id),
                )
            else:
                cx.execute(
                    "UPDATE bookings SET payment_status = ? WHERE booking_id = ?",
                    (payment_status, booking_id),
                )
            return "updated"

    # ------------------------------------------------------ cancel

    def cancel(self, booking_id: str, reason: str) -> str:
        """Mark a booking cancelled. Returns one of:
            'cancelled' — was confirmed, now cancelled
            'already_cancelled' — was already cancelled (no-op)
            'not_found' — no such booking
        Compensation step calls this; must be idempotent.
        """
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT status FROM bookings WHERE booking_id = ?",
                (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            if str(row["status"]) == "cancelled":
                return "already_cancelled"
            cx.execute(
                "UPDATE bookings SET status='cancelled', cancelled_at=?, cancel_reason=? "
                "WHERE booking_id = ?",
                (time.time(), reason, booking_id),
            )
            return "cancelled"

    # ------------------------------------------------------ the owner's changes

    def move(self, booking_id: str, slot: str, *, capacity: int | None = None) -> str:
        """Move a booking that still stands to another time. Returns:
            'moved'        — it now holds `slot`
            'not_standing' — it was cancelled, or never completed; not moved
            'not_found'    — no such booking
        `capacity` is how many bookings `slot` can take, checked under the same
        lock as in `upsert_confirmed`; a full time raises `SlotFull`.
        """
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT status, slot FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            if str(row["status"]) not in ("confirmed", "pending_payment"):
                return "not_standing"
            if capacity is not None and str(row["slot"]) != slot:
                held = int(cx.execute(
                    f"SELECT COUNT(*) AS n FROM bookings WHERE slot = ? AND {_HOLDS_SLOT}",
                    (slot, time.time() - HOLD_SECONDS),
                ).fetchone()["n"])
                if held >= capacity:
                    raise SlotFull(slot)
            cx.execute("UPDATE bookings SET slot = ? WHERE booking_id = ?", (slot, booking_id))
            return "moved"

    def mark_visit(self, booking_id: str, outcome: str) -> str:
        """Record how a visit went: "came", "no_show", or "" to take the mark
        back. A confirmed booking can be marked, and a marked one marked again.
        Returns 'updated', 'not_standing' or 'not_found'."""
        if outcome not in ("came", "no_show", ""):
            raise ValueError(f"mark_visit: unknown outcome {outcome!r}")
        status = "no_show" if outcome == "no_show" else "confirmed"
        came_at = time.time() if outcome == "came" else None
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT status FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
            if not row:
                return "not_found"
            if str(row["status"]) not in ("confirmed", "no_show"):
                return "not_standing"
            cx.execute(
                "UPDATE bookings SET status = ?, came_at = ? WHERE booking_id = ?",
                (status, came_at, booking_id),
            )
            return "updated"

    def mark_no_show(self, booking_id: str, no_show: bool) -> str:
        """The older switch: a no show, or not marked."""
        return self.mark_visit(booking_id, "no_show" if no_show else "")

    # ------------------------------------------------------ inspect

    def get(self, booking_id: str) -> Booking | None:
        with self._lock, self._connect() as cx:
            row = cx.execute(
                "SELECT * FROM bookings WHERE booking_id = ?", (booking_id,),
            ).fetchone()
        return _row_to_booking(row) if row else None

    def list_all(
        self,
        status: str | None = None,
        user_id: str | None = None,
        since: float | None = None,
        limit: int | None = None,
    ) -> tuple[list[Booking], int]:
        """Filtered listing for the admin surface.

        `user_id` matches `user_contact` — the chat path fills that column
        with the user_id when no explicit contact was given (session.py).
        Returns (rows newest-first, total matching before limit).
        """
        clauses: list[str] = []
        params: list[object] = []
        if status:
            clauses.append("status = ?")
            params.append(status)
        if user_id:
            clauses.append("user_contact = ?")
            params.append(user_id)
        if since is not None:
            clauses.append("created_at >= ?")
            params.append(float(since))
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""

        with self._lock, self._connect() as cx:
            total = int(cx.execute(
                f"SELECT COUNT(*) AS n FROM bookings{where}", tuple(params),
            ).fetchone()["n"])
            sql = f"SELECT * FROM bookings{where} ORDER BY created_at DESC"
            if limit is not None:
                sql += " LIMIT ?"
                params = [*params, int(limit)]
            rows = cx.execute(sql, tuple(params)).fetchall()
        return [_row_to_booking(r) for r in rows], total

    def delete_by_user(self, user_id: str) -> int:
        """Hard-delete a user's bookings (GDPR erasure). `user_id` matches the
        `user_contact` column. Returns the number of rows deleted."""
        if not user_id:
            return 0
        with self._lock, self._connect() as cx:
            cur = cx.execute("DELETE FROM bookings WHERE user_contact = ?", (user_id,))
            return int(cur.rowcount or 0)

    def held_on(self, date_iso: str) -> dict[str, int]:
        """slot → how many bookings hold it, for one day (`YYYY-MM-DD`)."""
        with self._lock, self._connect() as cx:
            rows = cx.execute(
                f"SELECT slot, COUNT(*) AS n FROM bookings WHERE slot LIKE ? AND {_HOLDS_SLOT} "
                "GROUP BY slot",
                (date_iso + "%", time.time() - HOLD_SECONDS),
            ).fetchall()
        return {str(r["slot"]): int(r["n"]) for r in rows}

    def count_by_status(self) -> dict[str, int]:
        with self._lock, self._connect() as cx:
            rows = cx.execute(
                "SELECT status, COUNT(*) AS n FROM bookings GROUP BY status",
            ).fetchall()
        return {str(r["status"]): int(r["n"]) for r in rows}


def _row_to_booking(r: sqlite3.Row) -> Booking:
    keys = r.keys()
    return Booking(
        booking_id=str(r["booking_id"]),
        idempotency_key=str(r["idempotency_key"]),
        business_id=str(r["business_id"]),
        slot=str(r["slot"]),
        user_contact=str(r["user_contact"] or ""),
        status=str(r["status"]),
        created_at=float(r["created_at"]),
        cancelled_at=float(r["cancelled_at"]) if r["cancelled_at"] is not None else None,
        cancel_reason=str(r["cancel_reason"]) if r["cancel_reason"] is not None else None,
        party_size=(int(r["party_size"]) if "party_size" in keys and r["party_size"] is not None else None),
        customer_name=(str(r["customer_name"]) if "customer_name" in keys and r["customer_name"] is not None else None),
        customer_email=(str(r["customer_email"]) if "customer_email" in keys and r["customer_email"] is not None else None),
        notes=(str(r["notes"]) if "notes" in keys and r["notes"] is not None else None),
        vertical=(str(r["vertical"]) if "vertical" in keys and r["vertical"] is not None else None),
        deposit_cents=(int(r["deposit_cents"]) if "deposit_cents" in keys and r["deposit_cents"] is not None else None),
        currency=(str(r["currency"]) if "currency" in keys and r["currency"] is not None else None),
        payment_intent_id=(str(r["payment_intent_id"]) if "payment_intent_id" in keys and r["payment_intent_id"] is not None else None),
        payment_status=(str(r["payment_status"]) if "payment_status" in keys and r["payment_status"] is not None else None),
        reminder_minutes=(int(r["reminder_minutes"]) if "reminder_minutes" in keys and r["reminder_minutes"] is not None else None),
        confirm_customer=(int(r["confirm_customer"]) if "confirm_customer" in keys and r["confirm_customer"] is not None else None),
        business_name=(str(r["business_name"]) if "business_name" in keys and r["business_name"] is not None else None),
        customer_phone=(str(r["customer_phone"]) if "customer_phone" in keys and r["customer_phone"] is not None else None),
        came_at=(float(r["came_at"]) if "came_at" in keys and r["came_at"] is not None else None),
    )


@lru_cache(maxsize=256)
def bookings_for(tenant_id: str) -> BookingsStore:
    """Per-tenant store, cached process-wide."""
    from tenancy.factory import cloud_home
    db_path = cloud_home() / "tenants" / tenant_id / "bookings.db"
    return BookingsStore(db_path)


def clear_cache() -> None:
    bookings_for.cache_clear()
