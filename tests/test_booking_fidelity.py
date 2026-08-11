"""Booking fidelity — party_size / customer_name / vertical persist through the
store and surface on the admin bookings API, so a merchant can prep."""
from __future__ import annotations

import pytest


@pytest.fixture()
def tmp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("PLNT_CLOUD_HOME", str(tmp_path))
    monkeypatch.setenv("PLNT_CLOUD_MEMORY_BACKEND", "stub")
    from workflows import bookings_store as bs
    bs.clear_cache()
    yield tmp_path
    bs.clear_cache()


def test_store_persists_and_returns_fidelity(tmp_home):
    from workflows.bookings_store import bookings_for

    store = bookings_for("t1")
    bid, was_new = store.upsert_confirmed(
        idempotency_key="k1", booking_id="bk_1", business_id="biz",
        slot="2026-08-14T19:00:00", user_contact="+91 99",
        party_size=4, customer_name="Aditi", customer_email="aditi@example.com",
        vertical="restaurant",
    )
    assert was_new
    b = store.get(bid)
    assert b is not None
    assert b.party_size == 4
    assert b.customer_name == "Aditi"
    assert b.customer_email == "aditi@example.com"
    assert b.vertical == "restaurant"


def test_admin_bookings_expose_fidelity(tmp_home):
    from workflows.bookings_store import bookings_for
    from surface.admin_v2 import _all_bookings

    bookings_for("t1").upsert_confirmed(
        idempotency_key="k2", booking_id="bk_2", business_id="biz",
        slot="2026-08-14T20:00:00", user_contact="u1",
        party_size=2, vertical="salon",
    )
    rows = _all_bookings("t1")
    assert len(rows) == 1
    row = rows[0]
    assert row["party_size"] == 2
    assert row["vertical"] == "salon"
    assert row["customer_name"] is None


def test_migration_adds_columns_to_legacy_db(tmp_home):
    """A bookings.db created before the fidelity columns existed gets them
    ALTERed in without data loss."""
    import sqlite3
    from pathlib import Path
    from workflows.bookings_store import BookingsStore, clear_cache

    db = tmp_home / "legacy.db"
    # Simulate the original (pre-fidelity) schema + one row.
    cx = sqlite3.connect(str(db))
    cx.executescript("""
        CREATE TABLE bookings (
            booking_id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE,
            business_id TEXT NOT NULL, slot TEXT NOT NULL, user_contact TEXT,
            status TEXT NOT NULL, created_at REAL NOT NULL,
            cancelled_at REAL, cancel_reason TEXT
        );
    """)
    cx.execute(
        "INSERT INTO bookings VALUES ('bk_old','kold','biz','2026-01-01T10:00:00',"
        "'u','confirmed',1.0,NULL,NULL)"
    )
    cx.commit()
    cx.close()

    clear_cache()
    store = BookingsStore(Path(db))  # __init__ runs the migration
    b = store.get("bk_old")
    assert b is not None and b.party_size is None  # legacy row survives, new col null
    # New writes can use the added columns.
    store.upsert_confirmed(
        idempotency_key="knew", booking_id="bk_new", business_id="biz",
        slot="2026-02-02T10:00:00", user_contact="u", party_size=6,
    )
    assert store.get("bk_new").party_size == 6
