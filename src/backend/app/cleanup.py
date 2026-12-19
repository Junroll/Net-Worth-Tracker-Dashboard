"""Offline, opt-in SQLite cleanup. Run from src/backend with python -m app.cleanup."""

import argparse
import json
import os
import sqlite3
import tempfile
from contextlib import closing
from itertools import zip_longest
from pathlib import Path

from sqlalchemy import URL, create_engine

from app.models.alert import AlertType
from app.schemas.setting import Preferences
from app.services.change_tracking import ENTITIES
from app.storage import initialize


def ident(name):
    return '"' + name.replace('"', '""') + '"'


def schema(db):
    return {
        (kind, name): sql
        for kind, name, sql in db.execute(
            "SELECT type,name,sql FROM sqlite_schema "
            "WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'"
        )
    }


def columns(db, table):
    return [r[1] for r in db.execute(f"PRAGMA table_xinfo({ident(table)})")]


def current_schema():
    # Use the real startup path. This includes migration bookkeeping and sync triggers.
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "template.db"
        engine = create_engine(URL.create("sqlite", database=str(path)))
        try:
            initialize(engine)
            with closing(sqlite3.connect(path)) as db:
                objects = schema(db)
                tables = {name: columns(db, name) for kind, name in objects if kind == "table"}
                return objects, tables
        finally:
            engine.dispose()


def check_integrity(db):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")


def backup(path):
    folder = path.parent / ".lumen-backups"
    folder.mkdir(exist_ok=True, mode=0o700)
    fd, name = tempfile.mkstemp(dir=folder, prefix="before-cleanup-", suffix=".db")
    os.close(fd)
    saved = Path(name)
    try:
        with (
            closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as source,
            closing(sqlite3.connect(saved)) as dest,
        ):
            source.backup(dest)
        with closing(sqlite3.connect(saved.as_uri() + "?mode=ro", uri=True)) as copy:
            check_integrity(copy)
    except Exception:
        saved.unlink(missing_ok=True)
        raise
    return saved


def settings_edits(db):
    supported = {*Preferences.model_fields, "dashboard", "last_market_eval_date"}
    targets = {"i": "ledger_items", "a": "accounts", "tx": "transactions"}
    live = {
        f"{prefix}{row[0]}"
        for prefix, table in targets.items()
        for row in db.execute(f"SELECT id FROM {table}")
    }
    result = []
    for key, raw in db.execute("SELECT id,config FROM user_settings"):
        config = json.loads(raw)
        if not isinstance(config, dict) or not isinstance(config.get("dashboard", {}), dict):
            raise ValueError("Unsupported settings format")
        cleaned = {k: v for k, v in config.items() if k in supported}
        dashboard = cleaned.get("dashboard", {})
        removed = len(config) - len(cleaned)
        for tag in list(dashboard):
            if tag in live:
                continue
            del dashboard[tag]
            removed += 1
        if removed:
            result.append((json.dumps(cleaned, allow_nan=False), key, removed))
    return result


def rebuild_alerts(db, objects, fields):
    """Use the current schema. A milestone's asset_id identifies a goal."""
    names = ", ".join(map(ident, fields))
    db.execute(f"CREATE TEMP TABLE saved_alerts AS SELECT {names} FROM main.alerts")
    db.execute("DROP TABLE main.alerts")
    db.execute(objects["table", "alerts"])
    db.execute(f"INSERT INTO main.alerts ({names}) SELECT {names} FROM temp.saved_alerts")
    db.execute("DROP TABLE temp.saved_alerts")


def check_references(db, tables, *, obsolete_alerts=(), legacy_alerts=False):
    """Report retained foreign key violations without exposing financial data."""
    count = 0
    for table in sorted(tables):
        keys = {
            row[0]: (row[3], row[4])
            for row in db.execute(f"PRAGMA main.foreign_key_list({ident(table)})")
        }
        for _, row_id, parent, key in db.execute(f"PRAGMA main.foreign_key_check({ident(table)})"):
            if table == "alerts" and row_id in obsolete_alerts:
                continue
            column, target = keys[key]
            if (
                legacy_alerts
                and (table, column, parent, target) == ("alerts", "asset_id", "ledger_items", "id")
                and db.execute(
                    """SELECT 1 FROM alerts a JOIN goals g
                       ON g.id=a.asset_id AND g.user_id=a.user_id
                       WHERE a.id=? AND a.type='GOAL_MILESTONE'""",
                    (row_id,),
                ).fetchone()
            ):
                continue
            count += 1
            if count <= 20:
                print(
                    f"Broken reference: {table} rowid={row_id} "
                    f"{column} -> {parent}.{target or 'PK'}"
                )
    if count:
        raise ValueError(f"{count} broken references in retained data. No changes committed.")


def verify_tracking(db):
    for table, key in ENTITIES.items():
        if db.execute(
            f"""SELECT 1 FROM {table} t LEFT JOIN lumen_records r
            ON r.entity=? AND r.local_id=t.{key} AND r.deleted=0
            WHERE r.record_id IS NULL LIMIT 1""",
            (table,),
        ).fetchone():
            raise ValueError(f"Untracked rows in {table}. Start Lumen once before cleaning.")
    check_references(db, [name for kind, name in schema(db) if kind == "table"])
    check_integrity(db)


def prune_schema(db, objects, extra, extra_columns):
    # Never copy price history or recreate a retained table just to remove chat.
    # Drop dependencies first. SQLite rejects unsafe column drops atomically.
    for kind in ("trigger", "view", "index", "table"):
        for obj, name in sorted(extra):
            if obj == kind:
                db.execute(f"DROP {kind} IF EXISTS main.{ident(name)}")
    for table, name in extra_columns:
        db.execute(f"ALTER TABLE {ident(table)} DROP COLUMN {ident(name)}")
    current = schema(db)
    for (kind, name), sql in objects.items():
        if kind in ("index", "trigger") and (kind, name) not in current:
            db.execute(sql)


def verify_retained(db, tables):
    # Compare retained records to the verified backup before targeted edits.
    for table, fields in tables.items():
        key = next(row[1] for row in db.execute(f"PRAGMA table_info({ident(table)})") if row[5])
        rows = (
            f"SELECT {','.join(map(ident, fields))} FROM {{}}.{ident(table)} ORDER BY {ident(key)}"
        )
        if any(
            a != b
            for a, b in zip_longest(
                db.execute(rows.format("main")), db.execute(rows.format("original"))
            )
        ):
            raise ValueError(f"Verification failed for {table}")


def audit(db):
    """Show relationships locally. No amounts, notes or account credentials."""
    print("Account groups and their ledger items:")
    groups = {(owner, str(key)): [] for key, owner in db.execute("SELECT id,user_id FROM accounts")}
    standalone = 0
    for owner, kind, raw in db.execute("SELECT user_id,category,attributes FROM ledger_items"):
        attrs = json.loads(raw or "null") or {}
        group = groups.get((owner, str(attrs.get("account_id"))))
        if group is not None and kind in ("CASH_CHECKING", "CASH_SAVINGS", "EQUITY", "CRYPTO"):
            label = attrs.get("ticker") or kind
            group.append(str(label))
        else:
            standalone += 1
    for key, owner, name in db.execute("SELECT id,user_id,name FROM accounts ORDER BY id"):
        members = groups[owner, str(key)]
        print(
            f"  a{key} {name!r}: {len(members)} items",
            repr(", ".join(members)) if members else "(empty group)",
        )
    print("Standalone ledger items:", standalone)
    print("Record identities by entity (active, deleted):")
    for entity, live, deleted in db.execute("""SELECT entity,sum(deleted=0),sum(deleted=1)
            FROM lumen_records GROUP BY entity ORDER BY entity"""):
        print(" ", entity, live, deleted)
    print("Alert counts:", dict(db.execute("SELECT type,count(*) FROM alerts GROUP BY type")))
    print(
        "Goals without optional tracking:",
        db.execute(
            "SELECT count(*) FROM goals WHERE id NOT IN (SELECT goal_id FROM goal_tracking)"
        ).fetchone()[0],
    )
    for table in ("equity_history", "crypto_history"):
        count, symbols = db.execute(
            f"SELECT count(*),count(DISTINCT ticker) FROM {table}"
        ).fetchone()
        print(f"{table}: {count} prices for {symbols} symbols")


def cleanup(path, *, apply=False, show_audit=False):
    path = Path(path).resolve(strict=True)
    objects, tables = current_schema()
    mode = "rw" if apply else "ro"
    with closing(sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True, timeout=2)) as db, db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA foreign_keys=OFF")
        if apply:
            db.execute("PRAGMA secure_delete=ON")
        db.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        existing = schema(db)
        if db.execute("PRAGMA user_version").fetchone()[0] > 1:
            raise ValueError("Unrecognized database version")
        if any(row[2] in ("virtual", "shadow") for row in db.execute("PRAGMA main.table_list")):
            raise ValueError("Unrecognized virtual table. Review this database manually.")
        changes = []
        extra_columns = []
        for table, fields in tables.items():
            actual = columns(db, table)
            if ("table", table) not in existing or not set(fields) <= set(actual):
                raise ValueError(
                    f"Missing current table or fields in {table}. Run the current app once first."
                )
            for name in set(actual) - set(fields):
                extra_columns.append((table, name))
                changes.append(f"Remove extra column {table}.{name}")
        if not db.execute("SELECT 1 FROM lumen_migrations WHERE name='cards-v1'").fetchone():
            raise ValueError("Missing card migration marker")
        # Upgraded databases use these explicit indexes in place of the unique
        # constraints SQLite creates automatically for a fresh price cache.
        price_indexes = {("index", f"uq_{market}_history_quote") for market in ("equity", "crypto")}
        extra = existing.keys() - objects.keys() - price_indexes
        for kind, name in sorted(extra):
            count = ""
            if kind == "table":
                n = db.execute(f"SELECT count(*) FROM {ident(name)}").fetchone()[0]
                count = f" ({n} rows)"
            changes.append(f"Remove extra {kind} {name}{count}")
        for kind, name in sorted(objects.keys() - existing.keys()):
            changes.append(f"Restore missing {kind} {name}")
        legacy_alerts = any(
            row[2:5] == ("ledger_items", "asset_id", "id")
            for row in db.execute("PRAGMA main.foreign_key_list(alerts)")
        )
        if legacy_alerts:
            changes.append("Rebuild alerts to support both goal and ledger item references")
        edits = settings_edits(db)
        if edits:
            changes.append(
                f"Remove {sum(n for _, _, n in edits)} obsolete settings or orphaned annotations"
            )
        valid = tuple(t.name for t in AlertType)
        obsolete = "type NOT IN (" + ",".join("?" for _ in valid) + ")"
        removed_alerts = {
            row[0] for row in db.execute("SELECT rowid FROM alerts WHERE " + obsolete, valid)
        }
        if removed_alerts:
            changes.append(f"Remove {len(removed_alerts)} unsupported alerts")
        print("Database:", path)
        print(f"Retaining {len(tables)} Lumen tables, including all price history.")
        if show_audit:
            audit(db)
        for change in changes:
            print("-", change)
        check_references(db, tables, obsolete_alerts=removed_alerts, legacy_alerts=legacy_alerts)
        if not changes:
            print("Already clean. No changes.")
            return None
        if not apply:
            print("Preview only. Review the removals before running with --apply.")
            return None
        saved = backup(path)
        print("Verified backup:", saved, flush=True)
        db.execute("ATTACH DATABASE ? AS original", (saved.as_uri() + "?mode=ro",))
        prune_schema(db, objects, extra, extra_columns)
        if legacy_alerts:
            rebuild_alerts(db, objects, tables["alerts"])
        verify_retained(db, tables)
        db.execute("DELETE FROM alerts WHERE " + obsolete, valid)
        db.executemany(
            "UPDATE user_settings SET config=? WHERE id=?", [(raw, key) for raw, key, _ in edits]
        )
        verify_tracking(db)
        db.commit()
        print("Cleanup committed. Keep the backup private.")
        return saved


def main():
    parser = argparse.ArgumentParser(
        description="Preview cleanup using the current Lumen schema. Stop Lumen first."
    )
    parser.add_argument("database", nargs="?", default="networth-dev.db")
    parser.add_argument(
        "--audit",
        action="store_true",
        help="Show account names, grouped holdings, tracking and alert counts locally.",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Back up and remove ALL non-Lumen schema objects and obsolete content.",
    )
    args = parser.parse_args()
    try:
        cleanup(args.database, apply=args.apply, show_audit=args.audit)
    except (sqlite3.Error, OSError, ValueError, RuntimeError) as exc:
        parser.exit(1, f"Cleanup stopped: {exc}\n")


if __name__ == "__main__":
    main()
