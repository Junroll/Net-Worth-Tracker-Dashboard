"""Bounded row comparisons and independently reopened, private recovery images."""

import hashlib
import os
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from .access import StartupError
from .history import catalog
from .validation import require, validate


def integrity(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)])
    require(not db.execute("PRAGMA foreign_key_check").fetchone())


def fingerprint(db, changes=None):
    """Canonical named columns, including absent nullable additions and empty new tables."""
    changes = changes or {}
    result = {}
    for (name,) in db.execute("SELECT name FROM sqlite_schema WHERE type='table'"):
        columns = {r[1] for r in db.execute(f"PRAGMA table_info({name})")}
        extra = {"scheduled_tasks": "details", "equity_history": "open_price"}.get(name)
        fields = sorted(columns | ({extra} if extra else set()))
        projection = ",".join(k if k in columns else "NULL" for k in fields)
        digest = hashlib.sha256()
        count = 0
        for row in db.execute(f"SELECT {projection} FROM {name} ORDER BY rowid"):
            count += 1
            if changes and name in ("accounts", "lumen_records", "maintenance_state"):
                data = dict(zip(fields, row, strict=True))
                if name == "accounts" and data["id"] in changes:
                    data["account_type"] = changes[data["id"]]
                if (
                    name == "lumen_records"
                    and data["entity"] == "accounts"
                    and (not data["deleted"] and data["local_id"] in changes)
                ):
                    data["revision"] += 1
                if name == "maintenance_state":
                    data["generation"] += len(changes)
                    data["net_worth_dirty_from"] = "0001-01-01"
                row = tuple(data.values())
            digest.update(repr(row).encode() + b"\n")
        result[name] = (count, digest.digest() if count else b"")
    return result


def expect_additions(expected, changes):
    for table in (
        "market_refresh",
        "maintenance_log",
        "exchange_rate_history",
        "account_balance_history",
        "net_worth_history",
    ):
        expected.setdefault(table, (0, b""))
    if "maintenance_state" not in expected:
        # Sorted columns of the new singleton after the dirty triggers have fired.
        seed = (
            None,
            None,
            len(changes),
            1,
            None,
            None,
            None,
            None,
            None,
            "0001-01-01" if changes else None,
            None,
            0,
        )
        expected["maintenance_state"] = (1, hashlib.sha256(repr(seed).encode() + b"\n").digest())


def sync_directory(path):
    if os.name != "nt":
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def backup(db, path, books, expected):
    size = (
        db.execute("PRAGMA page_size").fetchone()[0] * db.execute("PRAGMA page_count").fetchone()[0]
    )
    folder = path.parent / ".lumen-upgrades"
    folder.mkdir(mode=0o700, exist_ok=True)
    if (
        folder.is_symlink()
        or folder.is_junction()
        or (
            os.name != "nt"
            and (folder.stat().st_mode & 0o077 or folder.stat().st_uid != os.getuid())
        )
    ):
        raise StartupError("Check the privacy of the .lumen-upgrades directory.")
    needed = 4 * max(path.stat().st_size, size) + 16 * 1024**2
    if min(shutil.disk_usage(p).free for p in (folder, path.parent)) < needed:
        raise StartupError("Insufficient space for safe upgrade. Free disk space and retry.")
    work = Path(tempfile.mkdtemp(prefix="before-", dir=folder))
    temp = work / "unverified.sqlite"
    temp.touch(mode=0o600)
    with closing(sqlite3.connect(temp, timeout=0)) as target:
        db.backup(target)
        target.execute("PRAGMA journal_mode=DELETE")
    with closing(sqlite3.connect(temp.as_uri() + "?mode=ro", uri=True)) as copy:
        integrity(copy)
        require(
            copy.execute("PRAGMA user_version").fetchone()
            == db.execute("PRAGMA user_version").fetchone()
        )
        require(catalog(copy) == catalog(db))
        require(validate(copy, historical=True) == books and fingerprint(copy) == expected)
    with temp.open("rb+") as file:
        os.fsync(file.fileno())
    temp.rename(work / "verified.sqlite")
    for directory in (work, folder, path.parent):
        sync_directory(directory)
