"""One-time desktop upgrade before the ORM or scheduler opens the ledger."""

import os
import sqlite3
import sys
import tempfile
from contextlib import closing
from pathlib import Path


def prepare(directory: Path) -> tuple[str, bool]:
    # Embedded in the executable by the PyInstaller runtime hook, never from the environment.
    identity = getattr(sys, "_lumen_identity", None)
    if identity is None:
        raise RuntimeError("Start the packaged ledger from Lumen.")
    identifier, lab = identity
    if directory.name != identifier:
        raise RuntimeError("Ledger and desktop profile do not match.")
    if not lab:
        migrate(directory)
        return identity
    if directory.resolve().name != identifier or directory.is_symlink() or directory.is_junction():
        raise RuntimeError("Invalid Lab directory.")
    for name in ("lumen.db", "lumen.db-wal", "lumen.db-shm", "lumen.db-journal",
                 "automatic.json", ".lumen-recovery", "temp", "quotes", "WebView"):
        path = directory / name
        if path.is_symlink() or path.is_junction() or (path.is_file() and path.stat().st_nlink > 1):
            raise RuntimeError("Lab requires private files.")
    if not (directory / "lumen.db").exists() and any(
        (directory / ("lumen.db" + ext)).exists() for ext in ("-wal", "-shm", "-journal")
    ):
        raise RuntimeError("Incomplete Lab database. Preserve it for recovery.")
    scratch = directory / "temp"
    scratch.mkdir(exist_ok=True, mode=0o700)
    tempfile.tempdir = str(scratch)
    return identity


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
