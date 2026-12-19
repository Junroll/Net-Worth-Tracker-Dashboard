"""One-time conversion of this ledger's pre-2.6 credit card statements."""

import json
import logging
import sqlite3
import tempfile
import time
from contextlib import closing
from decimal import Decimal
from pathlib import Path

log = logging.getLogger("uvicorn.error")


def convert(events, opening):
    balance = Decimal(str(opening))
    pending = None
    for e in sorted(events, key=lambda e: e["date"]):
        amount = Decimal(str(e["amount"]))
        if e["type"] == "Charge":
            e["type"] = "Statement"
            pending = e["key"] if not balance else None
            balance += amount
        elif e["type"] == "Payment":
            if pending and 0 < amount <= balance:
                e["statement"] = pending
            balance -= amount
            if balance <= 0:
                pending = None
        else:
            pending = None
            balance = amount if e["type"] == "Valuation" else balance + amount


def verify(original, result):
    # Identical dated deltas preserve every historical balance and net worth.
    for e in result["lumen_events"]:
        if e["type"] == "Statement":
            e["type"] = "Charge"
        elif e["type"] == "Payment":
            e.pop("statement", None)
    if original != result:
        raise RuntimeError("Card history verification failed")


def backup(path, folder):
    folder.mkdir(exist_ok=True, mode=0o700)
    (folder / ".gitignore").write_text("*\n")
    with tempfile.NamedTemporaryFile(
        dir=folder, prefix="before-cards-", suffix=".db", delete=False
    ) as file:
        name = Path(file.name)
    with closing(sqlite3.connect(path)) as source, closing(sqlite3.connect(name)) as dest:
        source.backup(dest)
        if dest.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Card migration backup failed")
    log.info("Card migration backup saved to %s", name)
    return name.name


def migrate_cards(path):
    path = Path(path)
    folder = path.parent / ".lumen-backups"
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS lumen_migrations (name TEXT PRIMARY KEY, backup TEXT)"
        )
        marker = db.execute("SELECT backup FROM lumen_migrations WHERE name='cards-v1'").fetchone()
        if marker:
            name = marker[0]
            if (
                name
                and Path(name).name == name
                and name.startswith("before-cards-")
                and name.endswith(".db")
            ):
                saved = folder / name
                if (
                    saved.is_file()
                    and not saved.is_symlink()
                    and saved.stat().st_mtime < time.time() - 7 * 86400
                ):
                    saved.unlink()
                    db.execute("UPDATE lumen_migrations SET backup=NULL WHERE name='cards-v1'")
            return
        saved = None
        has_holdings = db.execute("PRAGMA table_info(holdings)").fetchone()
        table = "holdings" if has_holdings else "ledger_items"
        for key, raw, value in db.execute(
            f"SELECT id, attributes, value FROM {table} WHERE user_id=1 "
            "AND category='CREDIT_CARD' AND is_liability=1"
        ).fetchall():
            attrs = json.loads(raw or "null") or {}
            events = attrs.get("lumen_events", [])
            if not any(e["type"] == "Charge" for e in events):
                continue
            saved = saved or backup(path, folder)
            convert(events, attrs.get("lumen_opening", 0))
            db.execute(f"UPDATE {table} SET attributes=? WHERE id=?", (json.dumps(attrs), key))
            after, current = db.execute(
                f"SELECT attributes, value FROM {table} WHERE id=?", (key,)
            ).fetchone()
            if current != value:
                raise RuntimeError("Card balance changed")
            verify(json.loads(raw), json.loads(after))
        db.execute("INSERT INTO lumen_migrations VALUES ('cards-v1', ?)", (saved,))
