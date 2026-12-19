"""One atomic upgrade from the grouped/standalone ledger to account-owned holdings."""

import json
import logging
import sqlite3
import tempfile
from contextlib import closing
from itertools import zip_longest
from pathlib import Path

from sqlalchemy.dialects import sqlite
from sqlalchemy.schema import CreateIndex, CreateTable

from app.database import Base
from app.services.change_tracking import ENTITIES, install_triggers

log = logging.getLogger("uvicorn.error")


def exists(db, table):
    return db.execute(
        "SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name=?", (table,)
    ).fetchone()


def backup(path):
    folder = path.parent / ".lumen-backups"
    folder.mkdir(exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(
        dir=folder, prefix="before-alpha5-", suffix=".db", delete=False
    ) as f:
        saved = Path(f.name)
    with (
        closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as source,
        closing(sqlite3.connect(saved)) as dest,
    ):
        source.backup(dest)
        if dest.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Backup verification failed")
    log.info("Verified pre-alpha.5 backup at %s", saved)
    return saved


def create_table(db, name):
    model = Base.metadata.tables[name]
    for ddl in [CreateTable(model), *(CreateIndex(idx) for idx in model.indexes)]:
        db.execute(str(ddl.compile(dialect=sqlite.dialect())))


def upgrade_alerts(db):
    # Databases that skipped the alpha.4 helper can still have the legacy
    # ledger-only constraint, even for milestones which reference goals.
    if not any(
        row[2:5] == ("ledger_items", "asset_id", "id")
        for row in db.execute("PRAGMA main.foreign_key_list(alerts)")
    ):
        return
    for _, rowid, parent, _ in db.execute("PRAGMA main.foreign_key_check(alerts)"):
        if (
            parent != "ledger_items"
            or not db.execute(
                """SELECT 1 FROM alerts a JOIN goals g ON a.asset_id=g.id AND a.user_id=g.user_id
               WHERE a.id=? AND a.type='GOAL_MILESTONE'""",
                (rowid,),
            ).fetchone()
        ):
            raise RuntimeError(f"Unresolved historical alert {rowid}")
    columns = [r[1] for r in db.execute("PRAGMA table_info(alerts)")]
    if columns != list(Base.metadata.tables["alerts"].columns.keys()):
        raise RuntimeError("Unknown alert columns")
    db.execute("DROP TABLE main.alerts")
    create_table(db, "alerts")
    db.execute("INSERT INTO main.alerts SELECT * FROM original.alerts")


def normalize_accounts(db):
    db.execute("ALTER TABLE accounts ADD COLUMN portfolio BOOLEAN NOT NULL DEFAULT 1")
    db.execute("ALTER TABLE accounts ADD COLUMN account_type VARCHAR")
    db.execute("ALTER TABLE accounts ADD COLUMN bank VARCHAR")
    keys = {(owner, f"a{key}"): key for key, owner in db.execute("SELECT id,user_id FROM accounts")}
    db.execute("ALTER TABLE ledger_items RENAME TO holdings")
    # Renaming first lets SQLite retarget transaction, goal and task references.
    columns = [r[1] for r in db.execute("PRAGMA table_info(holdings)")]
    if set(columns) != set(Base.metadata.tables["holdings"].columns.keys()) - {"account_id"}:
        raise RuntimeError("Unknown holding columns. Review the source database.")
    names = ",".join(columns)
    rows = db.execute(f"SELECT {names} FROM holdings ORDER BY id").fetchall()
    db.execute("DROP TABLE holdings")
    create_table(db, "holdings")
    for row in rows:
        item = dict(zip(columns, row, strict=True))
        attrs = json.loads(item["attributes"] or "null") or {}
        parent = keys.get((item["user_id"], f"a{attrs.get('account_id')}"))
        if parent is None or item["category"] not in (
            "EQUITY",
            "CRYPTO",
            "CASH_CHECKING",
            "CASH_SAVINGS",
        ):
            parent = db.execute(
                """INSERT INTO accounts(user_id,name,created_at,updated_at,portfolio)
                VALUES(:user_id,coalesce(:name,''),:created_at,:updated_at,0)""",
                item,
            ).lastrowid
            keys[item["user_id"], f"i{item['id']}"] = parent
        if "account_id" in attrs:
            del attrs["account_id"]
            item["attributes"] = json.dumps(attrs, allow_nan=False)
        db.execute(
            f"INSERT INTO holdings({names},account_id) VALUES({','.join('?' for _ in columns)},?)",
            (*item.values(), parent),
        )
    for key, owner, raw in db.execute("SELECT id,user_id,config FROM user_settings").fetchall():
        config = json.loads(raw)
        changed = False
        for tag, meta in config.get("dashboard", {}).items():
            account = keys.get((owner, tag))
            if account is not None and ("bank" in meta or "type" in meta):
                db.execute(
                    "UPDATE accounts SET bank=?,account_type=? WHERE id=?",
                    (meta.pop("bank", None), meta.pop("type", None), account),
                )
                changed = True
        if changed:
            db.execute(
                "UPDATE user_settings SET config=? WHERE id=?",
                (json.dumps(config, allow_nan=False), key),
            )


def normalize_goals(db):
    db.execute("ALTER TABLE goals ADD COLUMN tracking JSON")
    db.execute("ALTER TABLE goals ADD COLUMN revision INTEGER NOT NULL DEFAULT 1")
    if exists(db, "goal_tracking"):
        for key, data, revision in db.execute("SELECT goal_id,data,revision FROM goal_tracking"):
            if (
                db.execute(
                    "UPDATE goals SET tracking=?,revision=? WHERE id=?", (data, revision, key)
                ).rowcount
                != 1
            ):
                raise RuntimeError("Unmatched goal tracking record")
        db.execute("DROP TABLE goal_tracking")


def verify(db):
    """Check the financial inputs losslessly, including every historical observation."""

    def equal(a, b):
        if any(x != y for x, y in zip_longest(db.execute(a), db.execute(b))):
            raise RuntimeError(f"Migration verification failed for {a}")

    for table in (
        "transactions",
        "equity_history",
        "crypto_history",
        "constellation_maps",
        "scheduled_tasks",
        "alerts",
        "users",
    ):
        if exists(db, table):
            equal(
                f"SELECT * FROM main.{table} ORDER BY rowid",
                f"SELECT * FROM original.{table} ORDER BY rowid",
            )
    equal(
        """SELECT id,user_id,name,created_at,updated_at
            FROM main.accounts WHERE portfolio=1 ORDER BY id""",
        "SELECT id,user_id,name,created_at,updated_at FROM original.accounts ORDER BY id",
    )
    cols = "id,user_id,name,category,value,current_price,is_liability,created_at,updated_at"
    equal(
        f"SELECT {cols} FROM main.holdings ORDER BY id",
        f"SELECT {cols} FROM original.ledger_items ORDER BY id",
    )
    groups = {
        (owner, f"a{i}"): (i, kind, bank)
        for i, owner, kind, bank in db.execute(
            "SELECT id,user_id,account_type,bank FROM main.accounts WHERE portfolio=1"
        )
    }
    for (
        i,
        owner,
        kind,
        raw,
        actual,
        parent,
        portfolio,
        account_type,
        bank,
        matching,
    ) in db.execute("""
        SELECT h.id,h.user_id,h.category,o.attributes,h.attributes,a.id,a.portfolio,
            a.account_type,a.bank,
            a.user_id IS h.user_id AND (a.portfolio OR (a.name=coalesce(o.name,'')
            AND a.created_at IS o.created_at AND a.updated_at IS o.updated_at))
        FROM main.holdings h JOIN original.ledger_items o ON o.id=h.id
        JOIN main.accounts a ON h.account_id=a.id"""):
        attrs = json.loads(raw or "null") or {}
        target = groups.get((owner, f"a{attrs.pop('account_id', None)}"))
        grouped = bool(target and kind in ("CASH_CHECKING", "CASH_SAVINGS", "EQUITY", "CRYPTO"))
        if (
            not matching
            or grouped != portfolio
            or (grouped and parent != target[0])
            or attrs != (json.loads(actual or "null") or {})
        ):
            raise RuntimeError("Holding ownership or attributes changed")
        if not portfolio:
            groups[owner, f"i{i}"] = (parent, account_type, bank)
    if len(groups) != db.execute("SELECT count(*) FROM main.accounts").fetchone()[0]:
        raise RuntimeError("Account count changed")
    equal(
        "SELECT id,user_id FROM main.user_settings ORDER BY id",
        "SELECT id,user_id FROM original.user_settings ORDER BY id",
    )
    for (
        owner,
        raw,
        old,
    ) in db.execute("""SELECT s.user_id,s.config,o.config FROM main.user_settings s
            JOIN original.user_settings o ON s.id=o.id"""):
        restored = json.loads(raw)
        previous = json.loads(old)
        for tag, meta in restored.get("dashboard", {}).items():
            if (owner, tag) in groups:
                _, kind, bank = groups[owner, tag]
                if "type" in previous["dashboard"][tag]:
                    meta["type"] = kind
                if "bank" in previous["dashboard"][tag]:
                    meta["bank"] = bank
        if restored != previous:
            raise RuntimeError("Settings changed")
    cols = ",".join(r[1] for r in db.execute("PRAGMA original.table_info(goals)"))
    equal(f"SELECT {cols} FROM main.goals ORDER BY id", "SELECT * FROM original.goals ORDER BY id")
    if db.execute("PRAGMA original.table_info(goal_tracking)").fetchone():
        equal(
            "SELECT id,tracking,revision FROM main.goals WHERE tracking IS NOT NULL ORDER BY id",
            "SELECT goal_id,data,revision FROM original.goal_tracking ORDER BY goal_id",
        )
    if db.execute("PRAGMA original.table_info(lumen_records)").fetchone():
        equal(
            """SELECT record_id,entity,local_id,revision,deleted,acknowledged_revision
              FROM main.lumen_records
              WHERE record_id IN (SELECT record_id FROM original.lumen_records)
              ORDER BY record_id""",
            """SELECT record_id,CASE entity WHEN 'ledger_items' THEN 'holdings' ELSE entity END,
              local_id, revision+(entity='goal_tracking' AND deleted=0),
              deleted OR entity='goal_tracking',
              acknowledged_revision FROM original.lumen_records ORDER BY record_id""",
        )
    if db.execute("PRAGMA main.foreign_key_check").fetchone() or db.execute(
        "PRAGMA main.integrity_check"
    ).fetchall() != [("ok",)]:
        raise RuntimeError("Database integrity check failed")


def normalize(path):
    path = Path(path).resolve()
    if not path.exists():
        return
    with closing(sqlite3.connect(path, uri=True, timeout=30)) as db, db:
        db.execute("PRAGMA foreign_keys=OFF")
        db.execute("BEGIN IMMEDIATE")
        if not exists(db, "ledger_items"):
            return
        if exists(db, "holdings") or db.execute("PRAGMA user_version").fetchone()[0] > 1:
            raise RuntimeError("Ambiguous database version")
        saved = backup(path)
        db.execute("ATTACH DATABASE ? AS original", (saved.as_uri() + "?mode=ro",))
        for table in (*ENTITIES, "ledger_items", "goal_tracking"):
            for action in ("add", "update", "delete"):
                db.execute(f"DROP TRIGGER IF EXISTS main.lumen_{table}_{action}")
        upgrade_alerts(db)
        normalize_accounts(db)
        normalize_goals(db)
        if exists(db, "lumen_records"):
            db.execute("UPDATE lumen_records SET entity='holdings' WHERE entity='ledger_items'")
            db.execute(
                "UPDATE lumen_records SET deleted=1, revision=revision+1 "
                "WHERE entity='goal_tracking' AND deleted=0"
            )
        if all(exists(db, t) for t in ENTITIES):
            install_triggers(db.execute)
        verify(db)
        db.execute("PRAGMA user_version=2")
