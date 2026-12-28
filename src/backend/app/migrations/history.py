"""Pinned SQLite catalog and ordered, transaction-neutral SQL assets."""

import hashlib
import json
import re
import sqlite3
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from .access import StartupError

SQL = Path(__file__).with_name("sql")
MANIFEST_SHA256 = "5a4580a972e88d023eff3e66508c7d31b8ddaf61504ad06bb62789931485f5f8"


def read_history(folder=SQL):
    content = (folder / "history.json").read_bytes()
    if hashlib.sha256(content).hexdigest() != MANIFEST_SHA256:
        raise ValueError("Changed migration history")
    history = json.loads(content)
    if not history or [s["version"] for s in history] != list(range(1, len(history) + 1)):
        raise ValueError("Invalid migration order")
    history = [s["files"] for s in history]
    names = [name for step in history for name, _ in step]
    if len(set(names)) != len(names) or set(names) != {p.name for p in folder.glob("*.sql")}:
        raise ValueError("Incomplete migration inventory")
    steps = []
    for version, step in enumerate(history, 1):
        if not step or step[0][0] != f"{version:03}.sql":
            raise ValueError("Invalid migration order")
        assets = []
        for name, digest in step:
            data = (folder / name).read_bytes()
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError("Changed migration asset")
            statements = []
            pending = ""
            for line in data.decode("utf8").splitlines(keepends=True):
                pending += line
                if sqlite3.complete_statement(pending):
                    statements.append(pending.strip())
                    pending = ""
            if pending.strip() or not statements:
                raise ValueError("Incomplete SQL")
            assets.append(tuple(statements))
        steps.append(tuple(assets))
    return tuple(steps)


def catalog(db):
    # Compare full SQLite DDL including literal whitespace, conditions, constraints
    # and implicit indexes. Only leading/trailing whitespace per line varies.
    rows = db.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema").fetchall()
    if len({r[1] for r in rows}) != len(rows):
        raise ValueError("Shadowed schema object")
    return {
        name: (kind, table, tuple(line.strip() for line in sql.splitlines()) if sql else None)
        for kind, name, table, sql in rows
    }


@lru_cache(maxsize=4)
def reference(steps, version):
    with closing(sqlite3.connect(":memory:")) as db:
        for statements, *_ in steps[: max(1, version)]:
            for statement in statements:
                db.execute(statement)
        canonical = catalog(db)
        variants = {}
        for addition in steps[0][1]:
            _, _, name, _, _, column, _ = addition.rstrip(";").split()
            db.execute(f"ALTER TABLE {name} DROP COLUMN {column}")
            absent = catalog(db)[name]
            db.execute(addition)
            variants[name] = (absent, catalog(db)[name], addition)
        return canonical, variants


def historical_objects(expected, actual, statements):
    """Accept only a released prefix of complete features, never arbitrary subsets."""
    features = [
        {"exchange_rate_history", "sqlite_autoindex_exchange_rate_history_1"},
        {f"ix_{t}_history_{s}" for t in ("crypto", "equity") for s in ("resolution", "day")},
        {
            name
            for name, (_, table, _) in expected.items()
            if name.startswith("dirty_")
            or table in {"net_worth_history", "account_balance_history", "maintenance_state"}
        },
        {"maintenance_log"},
        {"market_refresh", "ix_market_refresh_received_us", "sqlite_autoindex_market_refresh_1"},
    ]
    missing = set()
    for feature in features:
        if not missing and feature <= actual.keys():
            continue
        if feature & actual.keys():
            raise ValueError("Partial historical feature")
        missing.update(feature)
    for name in missing:
        expected.pop(name)
    result = []
    for statement in statements:
        if statement.startswith("INSERT"):
            if "maintenance_state" in missing:
                result.append(statement)
        elif statement.split()[2].split("(")[0] in missing:
            result.append(statement)
    return result


def recognize(db, steps):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version > len(steps):
        raise StartupError("This ledger needs a newer Lumen. Preserve it and update the app.")
    if version < 0 or db.execute("PRAGMA application_id").fetchone()[0]:
        raise ValueError("Unknown ledger version")
    actual = catalog(db)
    if not actual and not version:
        if (
            db.execute("PRAGMA freelist_count").fetchone()[0]
            or db.execute("PRAGMA page_count").fetchone()[0] > 1
            or db.execute("PRAGMA schema_version").fetchone()[0] > 1
        ):
            raise ValueError("Previously populated file")
        return version, None
    expected, variants = reference(steps, version)
    expected = expected.copy()
    pending = []
    if "lumen_migrations" in actual:
        # Exact alpha.5 card receipt. Preserve this inert history and never follow its path.
        expected.update(
            {
                "lumen_migrations": (
                    "table",
                    "lumen_migrations",
                    ("CREATE TABLE lumen_migrations (name TEXT PRIMARY KEY, backup TEXT)",),
                ),
                "sqlite_autoindex_lumen_migrations_1": ("index", "lumen_migrations", None),
            }
        )
    if not version:
        pending = historical_objects(expected, actual, steps[0][0])
    for name, (absent, appended, addition) in variants.items():
        if actual.get(name) == appended:
            expected[name] = appended
        elif not version and actual.get(name) == absent:
            expected[name] = absent
            pending.append(addition)
    if actual != expected:
        raise ValueError("Unrecognized ledger layout")
    if "lumen_migrations" in actual:
        rows = db.execute("SELECT name,backup FROM lumen_migrations LIMIT 2").fetchall()
        if (
            len(rows) != 1
            or rows[0][0] != "cards-v1"
            or (
                rows[0][1] is not None
                and not re.fullmatch(r"before-cards-[a-zA-Z0-9_-]+[.]db", rows[0][1])
            )
        ):
            raise ValueError("Unknown card receipt")
    return version, pending


def apply(db, steps, version, pending, transform):
    for number in range(version + 1, len(steps) + 1):
        statements = steps[number - 1][0]
        if number == 1 and pending is not None:
            statements = pending
        for statement in statements:
            db.execute(statement)
        if number == 1:
            transform(db)
        db.execute(f"PRAGMA user_version={number}")
