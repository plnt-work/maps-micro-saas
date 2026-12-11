"""The nightly copy of every business's data."""
from __future__ import annotations

import sqlite3
import tarfile

from scripts.backup import backup


def test_a_backup_holds_every_file_and_a_database_that_opens(tmp_path):
    """A plain copy of a database that is being written to can come out torn,
    and nobody finds out until the day it is needed."""
    home, dest = tmp_path / "home", tmp_path / "backups"
    shop = home / "tenants" / "sanjeevani"
    shop.mkdir(parents=True)
    (shop / "tenant.json").write_text('{"tenant_id": "sanjeevani"}')
    live = sqlite3.connect(str(shop / "bookings.db"))
    live.execute("PRAGMA journal_mode=WAL")
    live.execute("CREATE TABLE bookings (id TEXT)")
    live.execute("INSERT INTO bookings VALUES ('bk_1')")
    live.commit()
    # Still open, with a row that has not reached the main file yet.
    live.execute("INSERT INTO bookings VALUES ('bk_2')")
    live.commit()

    archive = backup(home, dest, now=1_800_000_000)
    live.close()
    assert archive.name == "plnt-20270115-080000.tar.gz"
    out = tmp_path / "restored"
    with tarfile.open(archive) as tar:
        names = sorted(tar.getnames())
        tar.extractall(out, filter="data")
    assert "plnt-cloud/tenants/sanjeevani/tenant.json" in names
    assert not [n for n in names if n.endswith(("-wal", "-shm", ".partial"))]
    restored = sqlite3.connect(str(out / "plnt-cloud" / "tenants" / "sanjeevani" / "bookings.db"))
    assert [r[0] for r in restored.execute("SELECT id FROM bookings ORDER BY id")] == ["bk_1", "bk_2"]
    restored.close()


def test_old_backups_are_dropped_and_the_newest_kept(tmp_path):
    home, dest = tmp_path / "home", tmp_path / "backups"
    home.mkdir()
    (home / "a.json").write_text("{}")
    made = [backup(home, dest, keep=3, now=1_800_000_000 + day * 86400).name for day in range(5)]
    assert sorted(p.name for p in dest.iterdir()) == made[-3:]
