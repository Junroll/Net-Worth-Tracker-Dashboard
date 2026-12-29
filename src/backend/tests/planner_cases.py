"""Build disposable inputs and call only Python's read-side oracle on each copy."""

import io
import json
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from contextlib import closing
from decimal import InvalidOperation
from itertools import product
from pathlib import Path

from reference_env import BACKEND
from reference_json import assert_json

# The parent sets HOME, storage and cwd before starting this interpreter.
if __name__ != "__main__" or Path.home() != Path.cwd() / "home" or not __debug__:
    raise RuntimeError("Run tests/planner_reference.py in an isolated checkout")

import pinned_upgrades as pinned  # noqa: E402
from legacy_writer import write  # noqa: E402

from app.migrations import classification, history, validation  # noqa: E402
from app.migrations.access import StartupError  # noqa: E402

STEPS = history.read_history()
FILES = json.loads((history.SQL / "history.json").read_bytes())[0]["files"]
REFS = {
    id(sql): {"asset": name, "statement": index}
    for (name, _), statements in zip(FILES, STEPS[0], strict=True)
    for index, sql in enumerate(statements, 1)
}
(SEED,) = [REFS[id(sql)] for sql in STEPS[0][0] if sql.startswith("INSERT")]
CASES = {}
BASE = Path.cwd() / "legacy.db"
ROOT = Path.cwd() / "cases"
ROOT.mkdir()
write(BASE)


def reference(path, cash):
    operations = []
    changes = []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0)) as db:
        for statement in ("PRAGMA query_only=ON", "PRAGMA trusted_schema=OFF", "BEGIN"):
            db.execute(statement)
        (version,) = db.execute("PRAGMA user_version").fetchone()
        result = dict(observed=version, target=len(STEPS), operations=operations, changes=changes)
        try:
            observed, pending = history.recognize(db, STEPS)
        except (ValueError, StartupError):
            kind = "UnsupportedSchema" if not 0 <= version <= len(STEPS) else "Malformed"
            return dict(result, disposition=f"Refused({kind})")
        assert version == observed
        if pending is None:
            disposition = "Initialize"
        elif version == len(STEPS):
            disposition = "Current"
        elif pending:
            disposition = "Upgrade"
        else:
            disposition = "Baseline"

        # Trace the actual apply ordering against a recorder with no connection.
        # Only the read-only classification query inside the transform touches data.
        class Recorder:
            def execute(self, sql):
                if sql.startswith("PRAGMA user_version="):
                    operations.append({"version": int(sql.split("=")[1])})
                else:
                    operations.append(REFS[id(sql)])

        def classify(_):
            if pending is not None:
                changes.extend([key, value] for key, value in classification.planned(db).items())
            operations.append({"classify": len(changes)})

        history.apply(Recorder(), STEPS, version, pending, classify)
        if cash is not None:
            try:
                validation.validate(db)
            except (ValueError, InvalidOperation):
                result["data"] = "Malformed"
            else:
                (result["data"],) = db.execute(
                    "SELECT price FROM transactions ORDER BY date DESC,id DESC LIMIT 1"
                ).fetchone()
            assert_json(result["data"], cash)
        return dict(result, disposition=disposition)


def case(label, disposition, sql="", *, base=BASE, edit=None, cash=None, seed=0, changes=None):
    folder = ROOT / label
    folder.mkdir()
    source = folder / "source.db"
    if base:
        shutil.copyfile(base, source)
    if sql or edit:
        with closing(sqlite3.connect(source)) as db, db:
            db.executescript(sql)
            if edit:
                edit(db)
    assert list(folder.iterdir()) == [source]
    py, rust = folder / "python.db", folder / "rust.db"
    for path in (py, rust):
        shutil.copyfile(source, path)
    before = {p: p.read_bytes() for p in folder.iterdir()}
    assert before[source] == before[py] == before[rust]
    expected = reference(py, cash)
    assert_json(reference(py, cash), expected)
    assert before == {p: p.read_bytes() for p in folder.iterdir()}
    assert expected["disposition"] == disposition, (label, expected)
    assert expected["operations"].count(SEED) == seed, label
    assert_json(expected["changes"], changes or [])
    if disposition == "Current":
        assert_json(expected["operations"], [])
    CASES[label] = expected


BAD = "Refused(Malformed)"
CARDS = "CREATE TABLE lumen_migrations (name TEXT PRIMARY KEY, backup TEXT);"


def layouts():
    case("empty", "Initialize", "VACUUM", base=None, seed=1)
    case("virgin", "Initialize", "PRAGMA user_version=0", base=None, seed=1)
    for label, sql in {
        "cookie": "VACUUM; PRAGMA schema_version=2",
        "used": "CREATE TABLE t(id); INSERT INTO t VALUES(1); DROP TABLE t",
        "foreign": "PRAGMA application_id=7",
        "empty-current": "PRAGMA user_version=1",
    }.items():
        case(label, BAD, sql, base=None)
    for version, details, opening in product([0, 1], *[["original", "appended", "missing"]] * 2):
        sql = f"PRAGMA user_version={version};"
        missing = []
        for ordinal, (layout, table, column, kind) in enumerate(
            [
                (details, "scheduled_tasks", "details", "JSON"),
                (opening, "equity_history", "open_price", "FLOAT"),
            ],
            1,
        ):
            if layout != "original":
                sql += f"ALTER TABLE {table} DROP COLUMN {column};"
            if layout == "appended":
                sql += f"ALTER TABLE {table} ADD COLUMN {column} {kind};"
            if layout == "missing":
                missing.append({"asset": "001-additions.sql", "statement": ordinal})
        label = f"v{version}-{details}-{opening}"
        if version:
            case(label, BAD if missing else "Current", sql)
        else:
            case(label, "Upgrade" if missing else "Baseline", sql)
            assert_json(CASES[label]["operations"], [*missing, {"classify": 0}, {"version": 1}])


def prefix(db, keep):
    if keep < 5:
        db.execute("DROP TABLE market_refresh")
    if keep < 4:
        db.execute("DROP TABLE maintenance_log")
    if keep < 3:
        for table in (
            "accounts",
            "holdings",
            "transactions",
            "user_settings",
            "crypto_history",
            "equity_history",
            "exchange_rate_history",
        ):
            for action in ("INSERT", "UPDATE", "DELETE"):
                db.execute(f"DROP TRIGGER dirty_{table}_{action}")
        for table in ("account_balance_history", "net_worth_history", "maintenance_state"):
            db.execute(f"DROP TABLE {table}")
    if keep < 2:
        for market in ("equity", "crypto"):
            for suffix in ("resolution", "day"):
                db.execute(f"DROP INDEX ix_{market}_history_{suffix}")
    if keep < 1:
        db.execute("DROP TABLE exchange_rate_history")


def historical():
    for keep in range(5):
        case(f"prefix-{keep}", "Upgrade", edit=lambda db: prefix(db, keep), seed=int(keep < 3))
    case(
        "alpha5",
        "Upgrade",
        CARDS
        + """
        INSERT INTO lumen_migrations VALUES('cards-v1',NULL);
        ALTER TABLE scheduled_tasks DROP COLUMN details;
        ALTER TABLE equity_history DROP COLUMN open_price;""",
        edit=lambda db: prefix(db, 0),
        seed=1,
    )
    for version in (0, 1):
        case(
            f"receipt-{version}",
            "Current" if version else "Baseline",
            CARDS + f"PRAGMA user_version={version};"
            "INSERT INTO lumen_migrations VALUES('cards-v1','before-cards-X_1-a.db')",
        )
    for label, rows in {
        "none": "",
        "other": "('other',NULL)",
        "two": "('cards-v1',NULL),('extra',NULL)",
        "path": "('cards-v1','before-cards-../x.db')",
        "empty": "('cards-v1','before-cards-.db')",
        "unicode": "('cards-v1','before-cards-é.db')",
        "suffix": "('cards-v1','before-cards-a.dbx')",
    }.items():
        case(
            "cards-" + label,
            BAD,
            CARDS + ("INSERT INTO lumen_migrations VALUES" + rows if rows else ""),
        )


def damage():
    for version in (-1, 2):
        case(
            f"unsupported-{version}", "Refused(UnsupportedSchema)", f"PRAGMA user_version={version}"
        )
    for name, sql in {
        "application": "PRAGMA application_id=1",
        "partial-index": "DROP INDEX ix_equity_history_day",
        "partial-trigger": "DROP TRIGGER dirty_accounts_UPDATE",
        "partial-market": "DROP INDEX ix_market_refresh_received_us",
        "hole": "DROP TABLE maintenance_log",
        "view": "DROP TABLE alerts; CREATE VIEW alerts AS SELECT 1",
        "obsolete-items": "CREATE TABLE ledger_items(id)",
        "obsolete-tracking": "CREATE TABLE goal_tracking(id)",
        "extra": "CREATE INDEX extra ON users(id)",
        "shadow": "CREATE TRIGGER users AFTER INSERT ON users BEGIN SELECT 1; END",
        "stale": "DROP TRIGGER lumen_accounts_add; CREATE TRIGGER lumen_accounts_add "
        "AFTER INSERT ON accounts BEGIN SELECT 1; END",
        "missing-key": "DROP INDEX lumen_live_record",
        "receipt-shape": "CREATE TABLE lumen_migrations(name TEXT PRIMARY KEY, backup TEXT)",
        "current-drift": "PRAGMA user_version=1; DROP TRIGGER lumen_accounts_update",
        "current-prefix": "PRAGMA user_version=1; DROP TABLE market_refresh",
    }.items():
        case(name, BAD, sql)
    case(
        "order",
        BAD,
        """
        PRAGMA writable_schema=ON;
        UPDATE sqlite_schema SET sql=replace(replace(replace(sql,
            'shares TEXT','swap TEXT'),'price TEXT','shares TEXT'),'swap TEXT','price TEXT')
        WHERE name='transactions';""",
    )
    for name, old, new in [
        ("type", "shares TEXT NOT NULL", "shares FLOAT NOT NULL"),
        ("null", "shares TEXT NOT NULL", "shares TEXT"),
        ("default", "link_id VARCHAR(32)", "link_id VARCHAR(32) DEFAULT 'x'"),
        ("fk", " ON DELETE CASCADE", ""),
        ("spacing", "shares TEXT", "shares  TEXT"),
        ("edges", "shares TEXT NOT NULL,", "  shares TEXT NOT NULL,  "),
    ]:

        def alter(db):
            db.execute("PRAGMA writable_schema=ON")
            assert (
                db.execute(
                    "UPDATE sqlite_schema SET sql=replace(sql,?,?) "
                    "WHERE name='transactions' AND instr(sql,?)",
                    (old, new, old),
                ).rowcount
                == 1
            )

        case(name, "Baseline" if name == "edges" else BAD, edit=alter)


def populated():
    # Independent labels, including unchanged accounts and space-only versus tab.
    accounts = [
        ("Bank", 0, None, "CASH_CHECKING", "Checking"),
        ("Jar", 0, "   ", "CASH_SAVINGS", "Savings"),
        ("Card", 0, "", "CREDIT_CARD", "Credit card"),
        ("House", 0, None, "REAL_ESTATE", "Property"),
        ("Car", 0, None, "VEHICLE", "Vehicle"),
        ("Debt", 0, None, "MORTGAGE", "Loan"),
        ("Painting", 0, None, "CUSTOM_ASSET", "Other asset"),
        ("Tokens", 0, "", "CRYPTO", "Crypto"),
        ("Shares", 0, "", "EQUITY", "Brokerage"),
        ("Tokens", 1, None, "CASH_CHECKING CRYPTO EQUITY", "Crypto"),
        ("Tokens", 1, "", "CASH_CHECKING EQUITY CRYPTO", "Brokerage"),
        ("Crypto", 1, None, "", "Crypto"),
        ("Crypto", 1, None, "CASH_SAVINGS", "Brokerage"),
        ("529 iRa", 1, "", "CRYPTO", "Retirement"),
        ("edu 529", 1, "", "EQUITY", "Education"),
        ("Company 401(k)", 1, "", "", "Retirement"),
        ("Pension", 1, "", "", "Retirement"),
        ("spiral_529", 1, "", "", "Brokerage"),
        ("İRA", 1, "", "", "Retirement"),
        ("Bank", 0, "IRA", "CASH_CHECKING", None),
        ("Fund", 1, " IRA ", "", None),
        ("Fund", 1, "\t", "", None),
        ("Fund", 1, "Brokerage", "", None),
        ("College", 1, "529 Plan", "", "Education"),
    ]
    accounts.extend(
        ("Fund", 1, alias, "", "Retirement")
        for alias in (
            "IRA",
            "Traditional IRA",
            "Roth IRA",
            "401(k)",
            "401k",
            "Roth 401(k)",
            "Roth 401k",
        )
    )
    expected = [[i, row[-1]] for i, row in enumerate(accounts, 1) if row[-1]]

    def seed(db):
        db.execute("INSERT INTO users(id) VALUES(1)")
        for key, (name, portfolio, current, categories, _) in reversed(
            list(enumerate(accounts, 1))
        ):
            db.execute(
                "INSERT INTO accounts(id,user_id,name,portfolio,account_type) VALUES(?,1,?,?,?)",
                (key, name, portfolio, current),
            )
            for j, category in reversed(list(enumerate(categories.split()))):
                db.execute(
                    "INSERT INTO holdings(id,account_id,user_id,category,value,"
                    "current_price,is_liability) VALUES(?,?,1,?,0,1,?)",
                    (key * 10 + j, key, category, category in {"CREDIT_CARD", "MORTGAGE"}),
                )
        validation.validate(db, historical=True)

    case("populated", "Baseline", edit=seed, changes=expected)
    case("populated-current", "Current", "PRAGMA user_version=1", edit=seed)

    def early(db):
        seed(db)
        prefix(db, 0)
        db.execute("ALTER TABLE scheduled_tasks DROP COLUMN details")

    case("populated-early", "Upgrade", edit=early, changes=expected, seed=1)


def cash_prices():
    good = ["1", "1.00", "0.10E+1", "100E-2", "1E-000", "+.1e1"]
    bad = [
        "0",
        "-0",
        "-0.00E+7",
        "2",
        "0.99999999999999999999999999999",
        "1.00000000000000000000000000001",
        "-1",
        "1E+",
        "NaN",
        "1E99999999999999999999999",
    ]
    for category, side in product(["CASH_CHECKING", "CASH_SAVINGS"], ["DEPOSIT", "WITHDRAW"]):
        for index, price in enumerate(good + bad):

            def seed(db):
                db.execute("INSERT INTO users(id) VALUES(1)")
                db.execute("INSERT INTO accounts(id,user_id,name,portfolio) VALUES(1,1,'Bank',0)")
                db.execute(
                    "INSERT INTO holdings(id,account_id,user_id,category,value,"
                    "current_price,is_liability) VALUES(1,1,1,?,0,1,0)",
                    (category,),
                )
                db.execute(
                    "INSERT INTO transactions(ledger_item_id,trade_type,shares,price,date) "
                    "VALUES(1,'DEPOSIT','10','1','2026-01-01'),(1,?,'2',?,'2026-01-02')",
                    (side, price),
                )

            case(
                f"cash-{category}-{side}-{index}",
                "Current",
                "PRAGMA user_version=1",
                edit=seed,
                cash=price if price in good else "Malformed",
            )


def policy():
    for label, raw, sidecars, reason in [
        ("missing", None, {}, "Missing"),
        ("zero", b"", {}, "Malformed"),
        ("garbage", bytes(512), {}, "Malformed"),
        ("orphan", None, {"-wal": b"orphan"}, "UnsupportedSnapshot"),
        ("journal", BASE.read_bytes(), {"-journal": b"interrupted"}, "UnsupportedSnapshot"),
        (
            "mixed",
            BASE.read_bytes(),
            {"-wal": b"wal", "-shm": b"shm", "-journal": b"journal"},
            "UnsupportedSnapshot",
        ),
    ]:
        label = "policy-" + label
        folder = ROOT / label
        folder.mkdir()
        for filename in ("source.db", "python.db", "rust.db"):
            if raw is not None:
                (folder / filename).write_bytes(raw)
            for suffix, data in sidecars.items():
                (folder / (filename + suffix)).write_bytes(data)
        CASES[label] = dict(
            observed=None,
            target=len(STEPS),
            disposition=f"Refused({reason})",
            operations=[],
            changes=[],
        )


def pinned_sources():
    for name, rev in pinned.WRITERS.items():
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            data = subprocess.check_output(["git", "archive", rev, "app"], cwd=BACKEND)
            with tarfile.open(fileobj=io.BytesIO(data)) as archive:
                archive.extractall(root / "source", filter="data")
            pinned.run(root, root / "source", pinned.WRITE, name)
            expected = {"alpha": BAD, "v1": "Upgrade", "v2": "Upgrade", "prior": "Baseline"}
            case("git-" + name, expected[name], base=root / "networth-dev.db")


layouts()
historical()
damage()
populated()
cash_prices()
policy()
if "--full-history" in sys.argv:
    pinned_sources()
print(json.dumps(dict(cases=CASES, seed=SEED)))
