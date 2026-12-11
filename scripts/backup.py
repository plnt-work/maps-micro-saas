"""Copy every business's data into one dated archive, and drop old archives.

    python scripts/backup.py

Reads PLNT_CLOUD_HOME (the data), BACKUP_DIR (where archives go, default
./backups) and BACKUP_KEEP (how many to keep, default 14). A SQLite file is
copied through SQLite's own backup, so one that is being written to at that
moment still comes out whole.
"""
from __future__ import annotations

import os
import shutil
import sqlite3
import tarfile
import tempfile
import time
from pathlib import Path


def backup(home: Path, dest: Path, keep: int = 14, now: float | None = None) -> Path:
    """Write `dest/plnt-<date>-<time>.tar.gz` holding a copy of `home`, then
    delete all but the newest `keep` archives. Returns the new archive."""
    dest.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime(now))
    archive = dest / f"plnt-{stamp}.tar.gz"
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "plnt-cloud"
        for src in sorted(home.rglob("*")):
            out = copy / src.relative_to(home)
            if src.is_dir():
                out.mkdir(parents=True, exist_ok=True)
            elif src.suffix == ".db":
                out.parent.mkdir(parents=True, exist_ok=True)
                with sqlite3.connect(str(src)) as live, sqlite3.connect(str(out)) as snap:
                    live.backup(snap)
            # A database's -wal and -shm files are part of the live file, not of the copy.
            elif not src.name.endswith((".db-wal", ".db-shm")):
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, out)
        partial = archive.with_suffix(".partial")
        with tarfile.open(partial, "w:gz") as tar:
            tar.add(copy, arcname="plnt-cloud")
        partial.replace(archive)
    for old in sorted(dest.glob("plnt-*.tar.gz"))[:-keep]:
        old.unlink()
    return archive


if __name__ == "__main__":
    made = backup(
        Path(os.environ.get("PLNT_CLOUD_HOME") or "~/.plnt-cloud").expanduser(),
        Path(os.environ.get("BACKUP_DIR") or "backups"),
        int(os.environ.get("BACKUP_KEEP") or 14),
    )
    print(f"backed up to {made}")
