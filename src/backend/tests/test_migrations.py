"""Regression evidence for the SQLite 0 -> 1 boundary. No production profiles."""

import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import UTC, datetime
from decimal import Decimal
from itertools import product
from pathlib import Path
from types import SimpleNamespace

import pytest
from legacy_writer import write
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import storage
from app.migrations import history, recovery
from app.migrations.access import StartupError, reserve
from app.migrations.validation import validate
from app.models.transaction import Transaction
from app.services import archive, backups, intervals, portable
from app.services.transactions import remove


def launch(path, production=False):
    with reserve(path):
        storage.open_file(path, production=production)


def sql(path, script):
    with closing(sqlite3.connect(path)) as db:
        db.executescript(script)


def copies(path):
    return list(path.parent.glob(".lumen-upgrades/*/verified.sqlite"))


def child(path, code, **options):
    env = dict(
        os.environ,
        HOME=str(path.parent),
        XDG_DATA_HOME=str(path.parent),
        TMPDIR=str(path.parent),
        PYTHON_KEYRING_BACKEND="keyring.backends.fail.Keyring",
        PYTHONPATH=str(Path(__file__).resolve().parents[1]),
    )
    env.pop("LUMEN_DESKTOP", None)
    return subprocess.run(
        [sys.executable, "-c", code, path.name],
        env=env,
        cwd=path.parent,
        capture_output=True,
        text=True,
        timeout=40,
        **options,
    )


@pytest.fixture
def ledger(tmp_path):
    path = tmp_path / "ledger.db"
    write(path)
    sql(
        path,
        """
    INSERT INTO users(id) VALUES(1);
    INSERT INTO accounts(id,user_id,name,portfolio,account_type) VALUES
        (11,1,'Bank',0,'Checking'),(12,1,'Fund',1,'IRA'),(13,1,'Debt',0,'Credit card');
    INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
        is_liability,attributes)
      VALUES(7,11,1,'Bank','CASH_CHECKING',497,1,0,'{}'),
            (8,12,1,'ETF','EQUITY',10,80,0,'{"ticker":"ABC"}'),
            (9,13,1,'Debt','CREDIT_CARD',35,1,1,'{"lumen_opening":0,"lumen_events":[
             {"key":"ms","type":"Statement","date":"2025-01-01","amount":45},
             {"key":"mp","type":"Payment","date":"2025-01-02","statement":"ms",
              "cashTx":44,"funding":7,"amount":10}]}');
    INSERT INTO transactions(id,ledger_item_id,date,shares,price,trade_type,link_id) VALUES
      (40,7,'2025-01-01','517','1','DEPOSIT',NULL),
      (41,8,'2025-01-02','0.125','80','BUY','pair'),
      (42,7,'2025-01-02','10','1','WITHDRAW','pair'),
      (44,7,'2025-01-02','10','1','WITHDRAW',NULL);
    INSERT INTO goals(id,user_id,title,goal_type,term_length,target_amount,target_date,tracking)
      VALUES(3,1,'Original','TARGET_BALANCE','LONG_TERM',100,'2028-01-01',
      '{"kind":"links","links":["i7:3","a12"]}'),
      (4,1,'Different','TARGET_BALANCE','LONG_TERM',200,'2028-01-01',NULL);
    INSERT INTO user_settings VALUES(1,1,'{"dashboard":{
      "i7":{"buckets":{"items":[{"key":3,"name":"Trip","created":"2025-01-01"}],
      "moves":[{"from":0,"to":3,"date":"2025-01-01","amount":5}],"next":4}},
      "tx40":{"parts":[[3,100],[0,51600]],"note":"i7 tx44 null","orbitId":"ended"},
      "tx44":{"hidden":"mp"}}}');
    INSERT INTO constellation_maps VALUES(1,2,'{"paths":[["One","#123456"]],
      "nodes":[{"id":5,"kind":"goal","icon":"gift","name":"Bound","goalId":3,
      "parents":[],"paths":[0]}],"free":{"5":[0,42]}}');
    INSERT INTO scheduled_tasks(id,user_id,title,recurrence,next_due,asset_id,details)
      VALUES(8,1,'Review','ONE_TIME','2027-01-01',7,'{"account":"i7","other":""}');
    INSERT INTO lumen_records(entity,local_id,revision,deleted) VALUES
      ('goal_tracking',3,4,1),('transactions',41,2,1),('transactions',41,3,1);
    UPDATE lumen_records SET acknowledged_revision=1;
    INSERT INTO exchange_rate_history VALUES ('INR','2000-01-01',80);
    INSERT INTO equity_history(ticker,date,interval,close_price) VALUES('ABC','2000-01-01','1d',23);
    UPDATE maintenance_state SET generation=34,net_worth_dirty_from='2025-01-01';
    """,
    )
    return path


def test_assets_empty_and_drift(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    folder = tmp_path / "assets"
    shutil.copytree(history.SQL, folder)
    steps = history.read_history(folder)
    manifest = folder / "history.json"
    original = manifest.read_bytes()
    records = json.loads(original)
    for altered in ([], records * 2, [{"version": 1, "files": records[0]["files"][::-1]}]):
        manifest.write_text(json.dumps(altered))
        with pytest.raises(ValueError):
            history.read_history(folder)
    manifest.write_bytes(original)
    asset = folder / "001.sql"
    asset.write_bytes(asset.read_bytes() + b" ")
    with pytest.raises(ValueError):
        history.read_history(folder)
    asset.unlink()
    with pytest.raises(ValueError):
        history.read_history(folder)
    old = tmp_path / "old.db"
    write(old)
    with closing(sqlite3.connect(old)) as db:
        expected = history.catalog(db)
        # Catalog digest from a separate de44c7a checkout on SQLite 3.55.
        assert hashlib.sha256(json.dumps(expected, sort_keys=True).encode()).hexdigest() == (
            "c2483d8bb19e660de8b349af683d0b0adb7ff3bb0c04ef53f62d86a660749cde"
        )
        assert expected == history.reference(steps, 1)[0]
    for existing in (False, True):
        path = tmp_path / f"empty{existing}.db"
        if existing:
            sql(path, "VACUUM")
        launch(path)
        with closing(sqlite3.connect(path)) as db:
            assert history.catalog(db) == expected
            assert db.execute("PRAGMA user_version").fetchone() == (1,)
            assert validate(db) == {}
        assert not copies(path)
    root = Path(__file__).resolve().parents[2]
    assert "app/migrations/sql" in (root / "frontend/package-local.mjs").read_text()
    for name in ("*.sql", "history.json"):
        assert f"!app/migrations/sql/{name}" in (root / "backend/.dockerignore").read_text()


@pytest.mark.parametrize("details,opening", product(("absent", "appended", "original"), repeat=2))
def test_shapes_and_restarts(ledger, details, opening):
    for table, column, kind, layout in (
        ("scheduled_tasks", "details", "JSON", details),
        ("equity_history", "open_price", "FLOAT", opening),
    ):
        if layout != "original":
            sql(ledger, f"ALTER TABLE {table} DROP COLUMN {column}")
        if layout == "appended":
            sql(ledger, f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    with closing(sqlite3.connect(ledger)) as db:
        before = recovery.fingerprint(db)
        expected = recovery.fingerprint(db, {12: "Retirement"})
    launch(ledger)
    (copy,) = copies(ledger)
    if os.name != "nt":
        assert copy.stat().st_mode & 0o777 == 0o600
        assert copy.parent.stat().st_mode & 0o777 == 0o700
    with closing(sqlite3.connect(copy)) as db:
        assert recovery.fingerprint(db) == before
        assert db.execute("PRAGMA user_version").fetchone() == (0,)
    image = ledger.read_bytes()
    for _ in range(2):
        launch(ledger)
        assert copies(ledger) == [copy] and ledger.read_bytes() == image
        with closing(sqlite3.connect(ledger)) as db:
            assert recovery.fingerprint(db) == expected
            assert db.execute(
                "SELECT generation,net_worth_dirty_from FROM maintenance_state"
            ).fetchone() == (35, "0001-01-01")
            books = validate(db)
            assert (books[7].units, books[8].basis, books[8].units) == (497, 10, Decimal(".125"))


@pytest.mark.parametrize("old", ["3.4.3", "3.5.0"])
def test_older_catalog(ledger, old):
    sql(ledger, "DROP TABLE market_refresh")
    if old == "3.4.3":
        sql(ledger, "DROP TABLE maintenance_log; ALTER TABLE equity_history DROP COLUMN open_price")
    with closing(sqlite3.connect(ledger)) as db:
        digest = hashlib.sha256(
            json.dumps(history.catalog(db), sort_keys=True).encode()
        ).hexdigest()
        assert (
            digest
            == {
                "3.4.3": "d8a30ba5fea614a6a6e3c5a27a6f983611032827a77868f430a3a91685f0a34b",
                "3.5.0": "9fd592f1fdb7ff94d7a7ada40dd0c25aa6e03452b4a6f87782faf6aaace8248d",
            }[old]
        )
    launch(ledger)
    launch(ledger)


@pytest.mark.parametrize(
    "damage",
    [
        "DROP TABLE maintenance_log",
        "DROP INDEX lumen_live_record",
        "DROP TABLE alerts",
        "CREATE VIEW extra AS SELECT 1",
        "CREATE TABLE extra(id INTEGER)",
        "DROP TRIGGER lumen_accounts_update; "
        "CREATE TRIGGER lumen_accounts_update AFTER UPDATE ON accounts BEGIN SELECT 1; END",
        "PRAGMA user_version=2",
        "PRAGMA user_version=1; ALTER TABLE scheduled_tasks DROP COLUMN details",
        "ALTER TABLE goals ADD COLUMN foo INTEGER",
        "UPDATE accounts SET user_id=NULL",
        "UPDATE goals SET user_id=2",
        "UPDATE accounts SET portfolio=2",
        "INSERT INTO accounts(user_id,name,portfolio) VALUES(1,'Orphan',0)",
        "INSERT INTO user_settings(config) VALUES('{}')",
        "DELETE FROM maintenance_state",
        "DELETE FROM lumen_records WHERE entity='transactions' AND deleted=0",
        "INSERT INTO lumen_records(entity,local_id) VALUES('accounts',999)",
        "UPDATE lumen_records SET acknowledged_revision=revision+1",
        "UPDATE lumen_records SET revision=1.5",
        "UPDATE lumen_records SET record_id='bad' WHERE entity='user_settings'",
        "UPDATE lumen_records SET deleted=0 WHERE entity='goal_tracking'",
        "UPDATE goals SET revision=0",
        "UPDATE holdings SET account_id=12 WHERE id=7",
        "UPDATE scheduled_tasks SET asset_id=8",
        'UPDATE scheduled_tasks SET details=\'{"account":"null"}\'',
        "UPDATE transactions SET shares='77' WHERE id=44",
        "UPDATE transactions SET trade_type='DEPOSIT' WHERE id=44",
        "UPDATE transactions SET link_id=NULL WHERE id=41",
        "UPDATE transactions SET shares='11' WHERE id=42",
        "UPDATE user_settings SET config=replace(config,'\"mp\"','\"mx\"')",
        "UPDATE user_settings SET config=replace(config,'[3,100]','[2,100]')",
        "UPDATE holdings SET attributes=replace(attributes,'45','5')",
        "UPDATE goals SET tracking=replace(tracking,'i7:3','i7:9')",
        "UPDATE goals SET tracking=replace(tracking,'i7:3','i8')",
        "UPDATE constellation_maps SET data=replace(data,'\"goalId\":3','\"goalId\":9')",
        "UPDATE constellation_maps SET data=replace(data,'\"paths\":[0]','\"paths\":[9]')",
        "UPDATE constellation_maps SET data=replace(data,'\"5\":[','\"6\":[')",
    ],
)
def test_reject_without_repair(ledger, damage):
    sql(ledger, damage)
    before = ledger.read_bytes()
    with pytest.raises(StartupError):
        launch(ledger)
    assert ledger.read_bytes() == before and not copies(ledger)


def test_labelled_wrong_live_graph_is_not_reinterpreted(ledger):
    # The external oracle knows this milestone originally meant goal 3.
    # With no surviving corroboration, both targets satisfy every stored constraint.
    sql(ledger, """UPDATE constellation_maps SET data=json_set(data,'$.nodes[0].goalId',4)""")

    def target(path):
        with closing(sqlite3.connect(path)) as db:
            return db.execute("""SELECT g.title FROM constellation_maps m JOIN goals g
              ON g.id=json_extract(m.data,'$.nodes[0].goalId')""").fetchone()[0]

    assert target(ledger) != "Original"
    # This independent, externally labelled negative control cannot be repaired.
    # Inject the same substitution into an otherwise valid upgrade below.
    assert target(ledger) == "Different"


def test_wrong_live_substitution_aborts_migration(ledger, monkeypatch):
    original = storage.classify

    def swap(db):
        original(db)
        db.execute("UPDATE constellation_maps SET data=json_set(data,'$.nodes[0].goalId',4)")
        assert not db.execute("PRAGMA foreign_key_check").fetchall()

    before = ledger.read_bytes()
    monkeypatch.setattr(storage, "classify", swap)
    with pytest.raises(StartupError):
        launch(ledger)
    assert ledger.read_bytes() == before
    with closing(sqlite3.connect(ledger)) as db:
        assert db.execute(
            "SELECT json_extract(data,'$.nodes[0].goalId') FROM constellation_maps"
        ).fetchone() == (3,)


def test_selective_tracking_cascade_reuse_and_reversal(ledger):
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        db.execute("PRAGMA foreign_keys=ON")
        query = (
            "SELECT record_id,revision,deleted FROM lumen_records "
            "WHERE entity='holdings' AND local_id=8"
        )
        uid, rev, _ = db.execute(query).fetchone()
        db.execute("UPDATE holdings SET value=20,current_price=160 WHERE id=8")
        assert db.execute(query).fetchone() == (uid, rev, 0)
        db.execute("UPDATE holdings SET name='Changed' WHERE id=8")
        assert db.execute(query).fetchone() == (uid, rev + 1, 0)
        db.execute("DELETE FROM holdings WHERE id=8")
        assert db.execute(
            "SELECT count(*) FROM lumen_records "
            "WHERE entity='transactions' AND local_id=41 AND deleted=1"
        ).fetchone() == (3,)
        db.rollback()
        assert db.execute(query).fetchone() == (uid, rev, 0)
        db.execute("UPDATE accounts SET name=name WHERE id=12")
        assert db.execute(
            "SELECT revision FROM lumen_records WHERE entity='accounts' AND local_id=12"
        ).fetchone() == (3,)
        db.rollback()
    engine = create_engine(f"sqlite:///{ledger}")
    with Session(engine) as session:
        assert set(remove(session, session.get(Transaction, 42))) == {41, 42}
        session.commit()
        intervals.prune(session, datetime(2026, 12, 28, tzinfo=UTC))
        session.commit()
    engine.dispose()
    sql(
        ledger,
        """INSERT INTO transactions(id,ledger_item_id,trade_type,date,shares,price)
        VALUES(41,7,'DEPOSIT','2025-01-03','1','1')""",
    )
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert validate(db)[7].units == 508
        assert db.execute("SELECT count(*) FROM equity_history").fetchone() == (1,)
        assert db.execute(
            "SELECT count(distinct record_id) FROM lumen_records "
            "WHERE entity='transactions' AND local_id=41"
        ).fetchone() == (4,)


@pytest.mark.parametrize("mode", ["writer", "wal-reader", "profile", "snapshot"])
def test_other_process_cannot_enter(ledger, mode, monkeypatch):
    script = """
import sys,sqlite3
from pathlib import Path
from app.storage import initialize
from sqlalchemy import create_engine
from app.migrations.access import StartupError
try:
    initialize(create_engine("sqlite:///"+sys.argv[1]))
except StartupError as e:
    assert "busy" in str(e), e
    sys.exit(17)
"""
    if mode == "snapshot":
        backup = recovery.backup

        def during(*args):
            probe = child(
                ledger,
                """
import sqlite3,sys
db=sqlite3.connect(sys.argv[1],timeout=0)
try:
    db.execute("BEGIN IMMEDIATE")
except sqlite3.OperationalError as e:
    assert 'locked' in str(e)
    sys.exit(17)
""",
            )
            assert probe.returncode == 17, probe.stderr
            backup(*args)

        monkeypatch.setattr(recovery, "backup", during)
        launch(ledger)
        return
    if mode == "profile":
        other = ledger.with_name("networth-dev.db")
        with reserve(ledger.with_name("lumen.db")):
            probe = child(other, script)
            assert not other.exists()
    else:
        with closing(sqlite3.connect(ledger)) as db:
            if mode == "wal-reader":
                db.execute("PRAGMA journal_mode=WAL")
                db.execute("BEGIN")
                db.execute("SELECT * FROM accounts").fetchall()
            else:
                db.execute("BEGIN IMMEDIATE")
            probe = child(ledger, script)
    assert probe.returncode == 17, probe.stderr
    assert not copies(ledger)


@pytest.mark.parametrize(
    "failure", ["space", "io", "corrupt", "integrity", "sql", "application", "disk"]
)
def test_fail_closed(ledger, monkeypatch, failure):
    sql(ledger, "ALTER TABLE scheduled_tasks DROP COLUMN details")
    original = ledger.read_bytes()

    def fail(*args):
        raise OSError("private description")

    if failure == "space":
        monkeypatch.setattr(shutil, "disk_usage", lambda p: SimpleNamespace(free=1))
    elif failure == "io":
        monkeypatch.setattr(recovery, "backup", fail)
    elif failure == "integrity":
        monkeypatch.setattr(recovery, "integrity", fail)
    elif failure == "corrupt":
        connect = sqlite3.connect

        def damaged(name, *args, **kwargs):
            if "unverified.sqlite?" in str(name):
                (file,) = ledger.parent.glob(".lumen-upgrades/*/unverified.sqlite")
                sql(file, "UPDATE transactions SET shares='99' WHERE id=40")
            return connect(name, *args, **kwargs)

        monkeypatch.setattr(sqlite3, "connect", damaged)
    else:

        def transform(db):
            if failure == "sql":
                db.execute("INSERT INTO missing_table VALUES(1)")
            elif failure == "disk":
                db.execute("PRAGMA max_page_count=1")
                db.execute("UPDATE accounts SET name=zeroblob(1000000)")
            else:
                db.execute("UPDATE transactions SET shares='100' WHERE id=40")

        monkeypatch.setattr(storage, "classify", transform)
    with pytest.raises(StartupError) as exc:
        launch(ledger)
    assert "private description" not in str(exc.value)
    assert ledger.read_bytes() == original
    if failure in ("sql", "disk", "application"):
        assert len(copies(ledger)) == 1
    else:
        assert not copies(ledger)


CRASH = """
import os,sys,sqlite3
from pathlib import Path
from app import storage
from app.migrations import recovery
phase = PHASE
def boundary(name):
    if name==phase:
        os._exit(77)
connect=sqlite3.connect
class Crash(sqlite3.Connection):
    def commit(self):
        final=self.execute("pragma user_version").fetchone()[0]==1
        if final: boundary("before-commit")
        super().commit()
        if final: boundary("after-commit")
    def execute(self,statement,*args):
        if "wal_checkpoint" in statement:
            boundary("before-checkpoint")
            result=super().execute(statement,*args)
            boundary("after-checkpoint")
            return result
        return super().execute(statement,*args)
def factory(*args,**kwargs):
    return connect(*args,**kwargs,factory=Crash)
sqlite3.connect=factory
backup=recovery.backup
def copy(*args):
    boundary("before-backup")
    backup(*args)
    boundary("after-backup")
recovery.backup=copy
link=os.link
def publish(*args):
    boundary("before-link")
    link(*args)
    boundary("after-link")
os.link=publish
path=Path(sys.argv[1])
with storage.reserve(path):
    storage.open_file(path,production=path.name=='lumen.db')
"""


@pytest.mark.parametrize(
    "phase",
    [
        "before-backup",
        "after-backup",
        "before-commit",
        "after-commit",
        "before-checkpoint",
        "after-checkpoint",
        "before-link",
        "after-link",
    ],
)
def test_abrupt_exit(ledger, phase):
    sql(ledger, "ALTER TABLE scheduled_tasks DROP COLUMN details")
    adoption = phase.endswith(("checkpoint", "link"))
    target = ledger
    if adoption:
        sql(ledger, "PRAGMA journal_mode=WAL")
        ledger = ledger.rename(ledger.with_name("networth-dev.db"))
        target = ledger.with_name("lumen.db")
    proc = child(target, CRASH.replace("PHASE", repr(phase)))
    assert proc.returncode == 77, proc.stderr
    if phase == "after-link":
        assert ledger.samefile(target)
        with pytest.raises(StartupError):
            launch(target, True)
        return
    with reserve(ledger), closing(sqlite3.connect(ledger)) as db:
        done = phase == "after-commit" or adoption
        assert db.execute("pragma user_version").fetchone() == (int(done),)
        assert db.execute("SELECT account_type FROM accounts WHERE id=12").fetchone() == (
            "Retirement" if done else "IRA",
        )
        assert (
            "details" in {r[1] for r in db.execute("PRAGMA table_info(scheduled_tasks)")}
        ) == done
        assert validate(db)[7].units == 497
        recovery.integrity(db)
    launch(target, adoption)
    launch(target, adoption)
    with closing(sqlite3.connect(target)) as db:
        assert db.execute("SELECT generation FROM maintenance_state").fetchone() == (35,)
        assert validate(db)[8].basis == 10


def test_skipping_steps_matches_stepwise(ledger, tmp_path):
    steps = history.read_history() + (
        (("CREATE INDEX second ON accounts(bank);",),),
        (("CREATE INDEX third ON accounts(account_type);",),),
    )
    other = tmp_path / "other.db"
    shutil.copyfile(ledger, other)
    for path, versions in ((ledger, [3]), (other, [1, 2, 3])):
        for version in versions:
            with reserve(path), closing(sqlite3.connect(path, isolation_level=None)) as db:
                storage.upgrade(db, path, steps[:version])
                assert db.execute("PRAGMA user_version").fetchone() == (version,)
    with closing(sqlite3.connect(ledger)) as a, closing(sqlite3.connect(other)) as b:
        assert history.catalog(a) == history.catalog(b)
        assert recovery.fingerprint(a) == recovery.fingerprint(b)


def test_desktop_rejection_never_dispatches_or_starts_jobs(tmp_path):
    profile = tmp_path / "app.lumen.local"
    profile.mkdir()
    path = profile / "lumen.db"
    sql(path, "CREATE TABLE private_sentinel(x)")
    before = path.read_bytes()
    result = child(
        path,
        """
import sys,asyncio,desktop,os
sys._lumen_identity=("app.lumen.local",False)
os.environ["LUMEN_DESKTOP"]="1"
from app import main
def fail(*args,**kwargs):
    os._exit(88)
main.BackgroundScheduler=main.startup_refresh=desktop.dispatch=fail
asyncio.run(desktop.main())
""",
        input='{"path":"/api/dashboard"}\n' * 2,
        check=True,
    )
    assert [json.loads(line)["status"] for line in result.stdout.splitlines()] == [503, 503]
    assert "private_sentinel" not in result.stdout + result.stderr and path.read_bytes() == before


def test_sidecar_refusal(tmp_path):
    path = tmp_path / "lumen.db"
    for ext in ("-shm", "-wal", "-journal"):
        sidecar = Path(str(path) + ext)
        sidecar.write_bytes(b"preserve")
        with pytest.raises(StartupError):
            launch(path, True)
        assert not path.exists() and sidecar.read_bytes() == b"preserve"
        sidecar.unlink()


def test_restart_avoids_price_scans_and_ddl(ledger):
    launch(ledger)
    with closing(sqlite3.connect(ledger, isolation_level=None)) as db:
        calls = []
        db.set_authorizer(lambda op, name, *args: calls.append((op, name)) or sqlite3.SQLITE_OK)
        for _ in range(2):
            storage.upgrade(db, ledger, history.read_history())
        assert not db.total_changes
        assert not any(
            name in ("equity_history", "crypto_history")
            or op
            in (
                sqlite3.SQLITE_CREATE_INDEX,
                sqlite3.SQLITE_CREATE_TRIGGER,
                sqlite3.SQLITE_UPDATE,
                sqlite3.SQLITE_INSERT,
                sqlite3.SQLITE_DELETE,
            )
            for op, name in calls
        )


@pytest.mark.parametrize("complete", [False, True])
def test_rich_archive_and_recovery(ledger, tmp_path, complete):
    launch(ledger)
    engine = create_engine(f"sqlite:///{ledger}")
    data = backups.export(engine, complete, {"currency": "EUR"})
    sql(ledger, "UPDATE accounts SET name='Before' WHERE id=11")
    with backups.staged(data) as (stage, info):
        assert info["preferences"] == {"currency": "EUR"}
        with reserve(ledger), pytest.raises(StartupError):
            backups.replace(engine, stage, {})
        recovery_path = backups.replace(engine, stage, {"currency": "USD"})
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert validate(db)[8].basis == 10
        assert db.execute("select id from transactions order by date,id").fetchall() == [
            (40,),
            (41,),
            (42,),
            (44,),
        ]
        assert db.execute("select count(*) from equity_history").fetchone() == (int(complete),)
        assert db.execute(
            "select count(*) from lumen_records where deleted=1 and acknowledged_revision=1"
        ).fetchone() == (3,)
        assert db.execute("select name from accounts where id=11").fetchone() == ("Bank",)
        assert "i7 tx44 null" in db.execute("select config from user_settings").fetchone()[0]
    staged = tmp_path / "recover.db"
    meta = archive.stage(Path(recovery_path), staged, lambda *_: None, lambda: False, recovery=True)
    assert meta["preferences"] == {"currency": "USD"}
    backups.replace(engine, staged, {})
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert db.execute("select name from accounts where id=11").fetchone() == ("Before",)
    backups.replace(engine)
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert validate(db) == {} and not db.execute("select * from lumen_records").fetchall()
    engine.dispose()


def test_invalid_stage_and_portable_rekey(ledger, tmp_path):
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        snapshot = portable.export_snapshot(db)
    target = tmp_path / "target.db"
    launch(target)
    with closing(sqlite3.connect(target)) as db:
        portable.restore_snapshot(db, snapshot)
        assert db.execute(
            "SELECT ledger_item_id FROM transactions ORDER BY date,id"
        ).fetchall() == [(1,), (2,), (1,), (1,)]
        assert validate(db)[1].units == 497
        assert db.execute("SELECT max(acknowledged_revision) FROM lumen_records").fetchone() == (0,)
    launch(target)
    before = target.read_bytes()
    sql(ledger, "UPDATE scheduled_tasks SET asset_id=8")
    source = tmp_path / "bad.lumen"
    with closing(sqlite3.connect(ledger)) as db:
        archive.write(db, source, False, {}, lambda *_: None)
    with pytest.raises(ValueError):
        archive.stage(source, tmp_path / "bad-stage.db", lambda *_: None, lambda: False)
    with pytest.raises(StartupError):
        archive.stage(source, target, lambda *_: None, lambda: False)
    assert target.read_bytes() == before


@pytest.mark.parametrize("details", ["{}", '{"account":null}', '{"account":""}'])
def test_missing_null_and_empty_task_links(ledger, details):
    with closing(sqlite3.connect(ledger)) as db, db:
        db.execute("UPDATE scheduled_tasks SET details=?", (details,))
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert db.execute("SELECT details FROM scheduled_tasks").fetchone() == (details,)


@pytest.mark.parametrize(
    "release,digest",
    [
        ("alpha.5", "80dda216dfbed18139c4160b7e53f66cadc8e4cd195649f91562dcaf4d7c15c4"),
        ("alpha.6", "2c3e71f27186baced208666ee622b4f403c3450b01f1e799e341c13895eecfb3"),
        ("3.2", "66f148cb5f918cfd311e7504f61d29e0e0c0ba937069c53ece6a92b7f64765f4"),
        ("3.4.1", "a55ad9d62139ed421ef260a7034f5adca6be175b91bf7d767fcaa92bcbd24da3"),
        ("3.4.2", "05339cfab75b20dfd4787365362dd951a9b83ac385a0c23090cd02442e16dae9"),
    ],
)
def test_historical_prefix(ledger, release, digest):
    with closing(sqlite3.connect(ledger)) as db:
        for (name,) in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='trigger' AND name LIKE 'dirty_%'"
        ).fetchall():
            db.execute(f"DROP TRIGGER {name}")
        for table in (
            "market_refresh",
            "maintenance_log",
            "account_balance_history",
            "net_worth_history",
            "maintenance_state",
        ):
            db.execute(f"DROP TABLE {table}")
        db.execute("ALTER TABLE equity_history DROP COLUMN open_price")
        if release != "3.4.2":
            for market in ("equity", "crypto"):
                for suffix in ("day", "resolution"):
                    db.execute(f"DROP INDEX ix_{market}_history_{suffix}")
        if release not in ("3.4.1", "3.4.2"):
            db.execute("DROP TABLE exchange_rate_history")
        if release.startswith("alpha"):
            db.execute("ALTER TABLE scheduled_tasks DROP COLUMN details")
        if release == "alpha.5":
            db.executescript("""CREATE TABLE lumen_migrations (name TEXT PRIMARY KEY, backup TEXT);
            INSERT INTO lumen_migrations VALUES ('cards-v1',NULL);""")
        assert (
            hashlib.sha256(json.dumps(history.catalog(db), sort_keys=True).encode()).hexdigest()
            == digest
        )
    launch(ledger)
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert validate(db)[8].basis == 10
        assert db.execute("SELECT generation FROM maintenance_state").fetchone() == (1,)


def test_stale_task_revision_and_invalid_replacement(ledger, tmp_path):
    from fastapi import HTTPException

    from app.schemas.task_change import TaskChange
    from app.services.tasks import save

    launch(ledger)
    engine = create_engine(f"sqlite:///{ledger}")
    with Session(engine) as session:
        stale = TaskChange(id=8, title="Old edit", date="2027-01-01", revision=5)
        with pytest.raises(HTTPException, match="Task changed"):
            save(session, stale, {})
    with backups.staged(backups.export(engine, False, {})) as (stage, _):
        sql(stage, "UPDATE transactions SET shares='2' WHERE id=44")
        with pytest.raises(ValueError):
            backups.replace(engine, stage, {})
    engine.dispose()
    launch(ledger)
    with closing(sqlite3.connect(ledger)) as db:
        assert validate(db)[7].units == 497


def test_recovery_copy_is_not_overwritten_after_retry(ledger, monkeypatch):
    def fail(db):
        raise sqlite3.OperationalError()

    with monkeypatch.context() as m:
        m.setattr(storage, "classify", fail)
        with pytest.raises(StartupError):
            launch(ledger)
    (first,) = copies(ledger)
    old = first.read_bytes()
    sql(ledger, "UPDATE accounts SET name='Later edit' WHERE id=11")
    launch(ledger)
    assert len(copies(ledger)) == 2 and first.read_bytes() == old
    with closing(sqlite3.connect(ledger)) as db:
        assert db.execute("SELECT name FROM accounts WHERE id=11").fetchone() == ("Later edit",)


def test_rejected_wal_preserves_evidence(ledger):
    child(
        ledger,
        """
import os,sqlite3,sys
db=sqlite3.connect(sys.argv[1])
db.execute("pragma journal_mode=WAL")
db.execute("pragma user_version=77")
os._exit(0)
""",
        check=True,
    )
    wal = Path(str(ledger) + "-wal")
    before = (ledger.read_bytes(), wal.read_bytes())
    with pytest.raises(StartupError, match="newer"):
        launch(ledger)
    assert before == (ledger.read_bytes(), wal.read_bytes())


def test_background_waits_for_valid_development_ledger(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app import main

    path = tmp_path / "networth-dev.db"
    sql(path, "CREATE TABLE unknown(id)")
    monkeypatch.setattr(main, "engine", create_engine(f"sqlite:///{path}"))
    monkeypatch.setattr(main, "startup_refresh", lambda: pytest.fail("unexpected refresh"))
    monkeypatch.setattr(main, "BackgroundScheduler", lambda: pytest.fail("unexpected jobs"))
    with pytest.raises(StartupError), TestClient(main.app):
        pytest.fail("invalid ledger became writable")


@pytest.mark.parametrize(
    "source,replacement",
    [
        ("shares TEXT NOT NULL", "shares FLOAT NOT NULL"),
        ("shares TEXT NOT NULL", "shares TEXT"),
        ("link_id VARCHAR(32)", "link_id VARCHAR(32) DEFAULT 'other'"),
        (" ON DELETE CASCADE", ""),
        ("date DATE NOT NULL", "date DATE NOT NULL UNIQUE"),
        ("shares TEXT NOT NULL,", "extra TEXT,"),
    ],
)
def test_changed_contract_fails_preflight(ledger, source, replacement):
    with closing(sqlite3.connect(ledger)) as db, db:
        db.execute("PRAGMA writable_schema=ON")
        row = db.execute(
            "UPDATE sqlite_schema SET sql=replace(sql,?,?) "
            "WHERE name='transactions' AND instr(sql,?)",
            (source, replacement, source),
        )
        assert row.rowcount == 1
    before = ledger.read_bytes()
    with pytest.raises(StartupError):
        launch(ledger)
    assert ledger.read_bytes() == before and not copies(ledger)


def test_no_classification_on_later_runtime_edits(ledger):
    launch(ledger)
    sql(ledger, "UPDATE accounts SET account_type='IRA' WHERE id=12")
    before = ledger.read_bytes()
    launch(ledger)
    assert ledger.read_bytes() == before and len(copies(ledger)) == 1


FIRST_LAUNCH = """
import os, sys
from pathlib import Path
from app import storage
from app.migrations import history

phase = PHASE
def stop(point):
    if phase == point:
        os._exit(77)

apply = history.apply
def initialize(db, *args):
    stop("before-schema")
    def trace(sql):
        if sql.startswith("CREATE TRIGGER"):
            stop("during-schema")
    db.set_trace_callback(trace)
    apply(db, *args)
history.apply = initialize
if phase.endswith("publish"):
    publish = storage.publish_new
    def interrupted(*args):
        stop("before-publish")
        publish(*args)
        stop("after-publish")
    storage.publish_new = interrupted

path = Path(sys.argv[1])
with storage.reserve(path):
    storage.open_file(path, production=True)
"""


@pytest.mark.parametrize(
    "phase", ["before-schema", "during-schema", "before-publish", "after-publish"]
)
def test_first_launch_interrupted(tmp_path, monkeypatch, phase):
    path = tmp_path / "lumen.db"
    result = child(path, FIRST_LAUNCH.replace("PHASE", repr(phase)))
    assert result.returncode == 77, result.stderr
    published = path.read_bytes() if path.exists() else None
    if published is not None:
        assert path.stat().st_nlink == 1
    retry = child(
        path,
        """
import sys
from pathlib import Path
from app.storage import open_file, reserve
path = Path(sys.argv[1])
with reserve(path):
    open_file(path, production=True)
""",
    )
    assert retry.returncode == 0, retry.stderr
    original = path.read_bytes()
    if phase == "after-publish":
        assert original == published
    else:
        assert published is None
    monkeypatch.setattr(history, "apply", lambda *_: pytest.fail("repeat migration"))
    for _ in range(2):
        launch(path, production=True)
        assert path.read_bytes() == original
    assert path.stat().st_nlink == 1
    assert list(tmp_path.glob("*.db")) == [path]
    assert not copies(path)
    with closing(sqlite3.connect(path)) as db:
        recovery.integrity(db)
        assert history.recognize(db, history.read_history()) == (1, [])
        assert db.execute("SELECT id,generation,publication FROM maintenance_state").fetchall() == [
            (1, 0, 0)
        ]
        assert validate(db) == {}


def test_competing_first_launch(tmp_path, monkeypatch):
    path = tmp_path / "lumen.db"
    publish = storage.publish_new

    def compete(source, target):
        other = child(
            path,
            """
import sys
from pathlib import Path
from app.storage import open_file, reserve, StartupError
path = Path(sys.argv[1])
try:
    with reserve(path):
        open_file(path, production=True)
except StartupError as e:
    assert "busy" in str(e), e
    sys.exit(17)
""",
        )
        assert other.returncode == 17, other.stderr
        assert not target.exists()
        publish(source, target)

    monkeypatch.setattr(storage, "publish_new", compete)
    launch(path, production=True)
    launch(path, production=True)
    assert path.stat().st_nlink == 1 and not copies(path)


@pytest.mark.parametrize("payload", [b"", b"unexpected target"])
def test_no_overwrite_at_publication(tmp_path, monkeypatch, payload):
    path = tmp_path / "lumen.db"
    publish = storage.publish_new

    def compete(source, target):
        # Simulate a non-cooperating writer after all preflight checks.
        target.write_bytes(payload)
        publish(source, target)

    monkeypatch.setattr(storage, "publish_new", compete)
    for _ in range(2):
        with pytest.raises(StartupError, match="Ambiguous"):
            launch(path, production=True)
        assert path.read_bytes() == payload


@pytest.mark.parametrize("conflict", ["lumen.db-journal", "networth-dev.db"])
def test_first_launch_rechecks_names(tmp_path, monkeypatch, conflict):
    path = tmp_path / "lumen.db"
    unexpected = tmp_path / conflict
    apply = history.apply

    def race(*args):
        apply(*args)
        unexpected.write_bytes(b"preserve")

    monkeypatch.setattr(history, "apply", race)
    with pytest.raises(StartupError, match="Ambiguous"):
        launch(path, production=True)
    assert not path.exists() and unexpected.read_bytes() == b"preserve"


def test_first_launch_gates_jobs_on_validation(tmp_path, monkeypatch):
    from contextlib import asynccontextmanager

    from fastapi.testclient import TestClient

    from app import main

    path = tmp_path / "networth-dev.db"
    monkeypatch.setattr(main, "engine", create_engine(f"sqlite:///{path}"))
    events = []

    def check(db):
        assert not path.exists()
        result = validate(db)
        events.append("validated")
        if events == ["validated"]:
            raise ValueError("reject first attempt")
        return result

    @asynccontextmanager
    async def jobs(_):
        assert path.exists()
        events.append("jobs")
        yield

    monkeypatch.setattr(storage, "validate", check)
    monkeypatch.setattr(main, "jobs", jobs)
    with pytest.raises(StartupError), TestClient(main.app):
        pytest.fail("failed validation exposed a ledger")
    assert events == ["validated"] and not path.exists()
    with TestClient(main.app):
        assert events == ["validated", "validated", "jobs"]
