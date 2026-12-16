"""SQLite v1. Upgrade only the development database, before any background work."""

import json
import logging
import sqlite3
import tempfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path

log = logging.getLogger("uvicorn.error")


def calendar_day(value):
    # Preserve the written calendar day, including legacy midnight and noon UTC.
    return datetime.fromisoformat(value).date().isoformat()


def migrate_transactions(path):
    path = Path(path)
    if not path.exists():
        return
    with sqlite3.connect(path) as db:
        db.row_factory = sqlite3.Row
        columns = {r["name"] for r in db.execute("pragma table_info(transactions)")}
        if not columns or "link_id" in columns:
            return
        if columns != {
            "id",
            "ledger_item_id",
            "trade_type",
            "shares",
            "price",
            "date",
            "created_at",
            "updated_at",
        }:
            raise RuntimeError(
                "Unexpected transaction schema. Review the development copy before upgrading."
            )
        db.execute("BEGIN IMMEDIATE")
        backup_dir = path.parent / ".lumen-backups"
        backup_dir.mkdir(exist_ok=True, mode=0o700)
        # The ignore rule travels with the backup directory across local branch switches.
        (backup_dir / ".gitignore").write_text("*\n")
        with tempfile.NamedTemporaryFile(
            dir=backup_dir, prefix="before-v1-", suffix=".db", delete=False
        ) as file:
            backup = Path(file.name)
        with sqlite3.connect(path) as source, sqlite3.connect(backup) as dest:
            source.backup(dest)
            if dest.execute("pragma integrity_check").fetchone()[0] != "ok":
                raise RuntimeError("Backup integrity check failed")
        log.info("Pre-migration SQLite backup saved to %s", backup)
        # Leave operational timestamps and all other tables intact.
        rows = db.execute("SELECT * FROM transactions ORDER BY id").fetchall()
        converted = []
        for row in rows:
            try:
                day = calendar_day(row["date"])
                for field in ("shares", "price"):
                    if not Decimal(str(row[field])).is_finite():
                        raise ValueError(field)
            except (TypeError, ValueError, ArithmeticError) as error:
                raise RuntimeError(f"Review transaction {row['id']} before migrating") from error
            converted.append(
                (
                    row["id"],
                    row["ledger_item_id"],
                    row["trade_type"],
                    str(row["shares"]),
                    str(row["price"]),
                    day,
                    row["created_at"],
                    row["updated_at"],
                )
            )
        indexes = db.execute("""SELECT sql FROM sqlite_master WHERE tbl_name='transactions'
            AND type IN ('index','trigger') AND sql IS NOT NULL""").fetchall()
        db.execute("""CREATE TABLE transactions_v1 (
            id INTEGER PRIMARY KEY NOT NULL, ledger_item_id INTEGER NOT NULL REFERENCES ledger_items(id) ON DELETE CASCADE,
            trade_type VARCHAR(8) NOT NULL, shares TEXT NOT NULL, price TEXT NOT NULL,
            date DATE NOT NULL, created_at DATETIME, updated_at DATETIME, link_id VARCHAR(32))""")
        db.executemany("INSERT INTO transactions_v1 VALUES (?,?,?,?,?,?,?,?,NULL)", converted)
        stored = db.execute("SELECT * FROM transactions_v1 ORDER BY id")
        if [tuple(row)[:-1] for row in stored] != converted:
            raise RuntimeError("Transaction verification failed")
        db.execute("DROP TABLE transactions")
        db.execute("ALTER TABLE transactions_v1 RENAME TO transactions")
        for index in indexes:
            db.execute(index[0])
        db.execute("CREATE INDEX ix_transactions_link_id ON transactions(link_id)")
        for item in db.execute(
            "SELECT id,attributes FROM ledger_items WHERE attributes IS NOT NULL"
        ).fetchall():
            attrs = json.loads(item["attributes"])
            if isinstance(attrs, dict) and attrs.get("date_purchased"):
                day = calendar_day(attrs["date_purchased"])
                if attrs["date_purchased"] != day:
                    attrs["date_purchased"] = day
                    db.execute(
                        "UPDATE ledger_items SET attributes=? WHERE id=?",
                        (json.dumps(attrs), item["id"]),
                    )
        if db.execute("pragma integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Migrated database failed integrity check")
        db.execute("PRAGMA user_version=1")
        return backup
