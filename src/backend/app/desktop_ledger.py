"""One-time desktop upgrade before the ORM or scheduler opens the ledger."""

import os
import sqlite3
from contextlib import closing
from pathlib import Path


def migrate(directory: Path) -> None:
    target = directory / "lumen.db"
    if target.exists():
        return
    if any(Path(str(target) + ext).exists() for ext in ("-wal", "-shm", "-journal")):
        raise RuntimeError("Found incomplete lumen.db files. Preserve them for recovery.")
    old = directory / "networth-dev.db"
    if not old.exists():
        return
    # Recover any committed WAL frames and require sole access before switching names.
    # Never copy the main file by itself while a journal is live.
    with closing(sqlite3.connect(old.resolve().as_uri() + "?mode=rw", uri=True)) as db:
        db.execute("PRAGMA locking_mode=EXCLUSIVE")
        db.execute("BEGIN EXCLUSIVE")
        db.commit()
        if db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]:
            raise RuntimeError("Close other copies of Lumen and reopen to finish upgrading.")
        if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise RuntimeError("The previous ledger failed its integrity check.")
    # Same-directory hard link publishes atomically without overwriting another launch.
    # A crash between link and unlink leaves both names pointing to the same ledger.
    try:
        os.link(old, target)
    except FileExistsError:
        return
    old.unlink()
