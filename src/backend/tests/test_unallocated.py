"""Exercise dashboard writes through the same file boundary as startup and restore."""

import json
import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session

from app import storage
from app.database import enforce_foreign_keys, get_db
from app.main import app
from app.migrations.validation import validate
from app.models.user import User
from app.services import archive, backups


@pytest.fixture
def dashboard(tmp_path, monkeypatch):
    path = tmp_path / "lumen.db"
    engine = create_engine(f"sqlite:///{path}")
    event.listen(engine, "connect", enforce_foreign_keys)
    storage.initialize(engine)
    with Session(engine) as db:
        db.add(User(id=1))
        db.commit()

    def request_db():
        with Session(engine, autoflush=False) as db:
            yield db

    # No lifespan jobs. Only the database dependency is replaced.
    monkeypatch.setitem(app.dependency_overrides, get_db, request_db)
    with closing(TestClient(app)) as client:
        try:
            yield path, engine, client
        finally:
            engine.dispose()


def post(client, **command):
    response = client.post("/api/dashboard", json=command)
    assert response.status_code == 200, response.text
    return response.json()["key"]


def bank(client):
    return post(client, op="create", name="Bank", type="Checking", amount=200, day="2025-01-01")


def check_deposit(path, engine, client, identity):
    engine.dispose()
    storage.initialize(engine)
    with closing(sqlite3.connect(path)) as db:
        assert validate(db)[1].units == 210
        assert db.execute("SELECT value FROM holdings").fetchall() == [(210,)]
        assert transactions(db) == identity
    data = client.get("/api/dashboard").json()
    assert "buckets" not in data["accounts"][0]
    assert [e["key"] for e in data["events"]] == ["t1", "t2"]
    deposit = data["events"][1]
    assert deposit["type"] == "Deposit" and deposit["amount"] == 10
    assert deposit["parts"] == [[0, 1000]]


def transactions(db):
    return db.execute(
        "SELECT t.id, t.ledger_item_id, t.trade_type, t.shares, t.date, r.record_id, r.revision "
        "FROM transactions t JOIN lumen_records r ON r.entity='transactions' "
        "AND r.local_id=t.id AND r.deleted=0 ORDER BY t.id"
    ).fetchall()


@pytest.mark.parametrize("complete", [False, True])
def test_dashboard_deposit_roundtrip(dashboard, complete):
    path, engine, client = dashboard
    key = bank(client)
    post(client, op="transaction", key=key, type="Deposit", amount=10, parts=[[0, 1000]])
    engine.dispose()
    with closing(sqlite3.connect(path)) as db:
        identity = transactions(db)
        assert len(identity) == 2
        assert db.execute("SELECT value FROM holdings").fetchall() == [(210,)]
    for _ in range(2):
        check_deposit(path, engine, client, identity)
    payload = backups.export(engine, complete, {})
    backups.replace(engine)
    with backups.staged(payload) as (stage, info):
        assert info["kind"] == ("complete" if complete else "standard")
        backups.replace(engine, stage, {})
    for _ in range(2):
        check_deposit(path, engine, client, identity)


@pytest.mark.parametrize("version", [0, 1])
def test_persisted_unallocated(tmp_path, version):
    from legacy_writer import write

    path = tmp_path / "lumen.db"
    engine = create_engine(f"sqlite:///{path}")
    if version:
        storage.initialize(engine)
    else:
        write(path)
    # Persist the pre-fix rows independently of the current dashboard writer.
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            INSERT INTO users(id) VALUES(1);
            INSERT INTO accounts(id,user_id,name,portfolio,account_type)
                VALUES(1,1,'Bank',0,'Checking');
            INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
                is_liability,attributes) VALUES(1,1,1,'Bank','CASH_CHECKING',210,1,0,'{}');
            INSERT INTO transactions(id,ledger_item_id,date,shares,price,trade_type)
                VALUES(1,1,'2025-01-01','200','1','DEPOSIT'),
                      (2,1,'2026-12-28','10','1','DEPOSIT');
            INSERT INTO user_settings VALUES(1,1,'{"dashboard":{
                "i1":{"start":"2025-01-01","checked":"2026-12-28","customLabel":"",
                      "include":true,"visible":true,"remind":30,"closed":null},
                "tx2":{"note":"","parts":[[0,1000]],"type":"Deposit"}}}');
        """)
        identity = transactions(db)
        config = db.execute("SELECT config FROM user_settings").fetchone()
    original = path.read_bytes()
    for _ in range(2):
        storage.initialize(engine)
        with closing(sqlite3.connect(path)) as db:
            assert db.execute("PRAGMA user_version").fetchone() == (1,)
            assert validate(db)[1].units == 210
            assert transactions(db) == identity
            assert db.execute("SELECT config FROM user_settings").fetchone() == config
        if version:
            assert path.read_bytes() == original
    assert len(list(tmp_path.glob(".lumen-upgrades/*/verified.sqlite"))) == 1 - version


def test_withdraw_transfer_and_custom_split(dashboard):
    path, engine, client = dashboard
    key = bank(client)
    dest = post(client, op="create", name="Save", type="Savings", day="2025-01-01")
    post(client, op="transaction", key=key, type="Withdraw", amount=5, parts=[[0, -500]])
    post(
        client,
        op="transaction",
        key=key,
        type="Transfer",
        other=dest,
        amount=25,
        parts=[[0, -2500]],
        otherParts=[[0, 2500]],
    )
    engine.dispose()
    storage.initialize(engine)
    post(client, op="bucket", key=dest, action="create", name="Trip", day="2025-01-02")
    post(client, op="transaction", key=dest, type="Deposit", amount=10, parts=[[0, 400], [1, 600]])
    before = path.read_bytes()
    for parts in ([[0, -100], [1, 1100]], [[0, 1000], [1, 0]]):
        response = client.post(
            "/api/dashboard",
            json=dict(op="transaction", key=dest, type="Deposit", amount=10, parts=parts),
        )
        assert response.status_code == 409
        engine.dispose()
        storage.initialize(engine)
        assert path.read_bytes() == before
    with closing(sqlite3.connect(path)) as db:
        books = validate(db)
        assert books[1].units == 170 and books[2].units == 35
    events = client.get("/api/dashboard").json()["events"]
    assert events[1]["parts"] == [[0, -500]]
    assert events[2]["type"] == "Transfer" and events[2]["parts"] == [[0, -2500]]
    assert events[2]["otherParts"] == [[0, 2500]]
    assert events[3]["parts"] == [[0, 400], [1, 600]]


@pytest.mark.parametrize(
    "parts, status",
    [
        ([[0, 500], [0, 500]], 409),
        ([[0, 999]], 409),
        ([[1, 1000]], 409),
        ([[0, -1000]], 409),
        ([[False, 1000]], 422),
        ([[0, 1000.0]], 422),
    ],
)
def test_bad_parts_rejected_by_writer_startup_and_archive(dashboard, parts, status):
    path, engine, client = dashboard
    key = bank(client)
    engine.dispose()
    before = path.read_bytes()
    response = client.post(
        "/api/dashboard",
        json=dict(op="transaction", key=key, type="Deposit", amount=10, parts=parts),
    )
    assert response.status_code == status
    engine.dispose()
    storage.initialize(engine)
    assert path.read_bytes() == before

    # Bypass the writer. Keep the right magnitude on the opening deposit so
    # malformed types, missing keys and duplicates are tested independently.
    with closing(sqlite3.connect(path)) as db:
        db.execute("UPDATE transactions SET shares='10'")
        config = {"dashboard": {"tx1": {"parts": parts}}}
        db.execute("UPDATE user_settings SET config=?", (json.dumps(config),))
        db.commit()
        with pytest.raises(ValueError):
            archive.validate(db, complete=False)
    with pytest.raises(storage.StartupError):
        storage.initialize(engine)


def test_portfolio_cash_cannot_use_unallocated(dashboard):
    path, engine, client = dashboard
    key = post(client, op="create", name="Portfolio", type="Brokerage", amount=10, day="2025-01-01")
    engine.dispose()
    before = path.read_bytes()
    response = client.post(
        "/api/dashboard",
        json=dict(op="transaction", key=key, type="Deposit", amount=10, parts=[[0, 1000]]),
    )
    assert response.status_code == 409
    engine.dispose()
    storage.initialize(engine)
    assert path.read_bytes() == before
    with closing(sqlite3.connect(path)) as db:
        assert transactions(db)[0][:2] == (1, 1)
        db.execute(
            """UPDATE user_settings SET config='{"dashboard":{"tx1":{"parts":[[0,1000]]}}}'"""
        )
        db.commit()
    with pytest.raises(storage.StartupError):
        storage.initialize(engine)
