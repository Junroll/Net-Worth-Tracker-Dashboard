import base64
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.schemas.dashboard import Command
from app.services import backups, maintenance, snapshots
from app.services.books import today
from app.services.dashboard_commands import apply
from app.storage import initialize


@pytest.fixture
def engine(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'ledger.db'}")
    initialize(engine)
    with Session(engine, autoflush=False) as db:
        apply(
            db,
            Command(
                op="create",
                name="Cash",
                type="Checking",
                amount=49,
                day=today() - timedelta(days=3),
            ),
            BackgroundTasks(),
        )
        db.commit()
        snapshots.refresh(db)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO crypto_history(ticker,date,close_price) VALUES('BTC','2021-01-01',500)"
        )
        conn.exec_driver_sql("INSERT INTO exchange_rate_history VALUES('INR','2021-01-01',80)")
    yield engine
    engine.dispose()


@pytest.mark.parametrize("complete", [True, False])
def test_backup(engine, complete):
    file = backups.export(engine, complete, {"currency": "EUR"})
    with engine.begin() as conn:
        conn.exec_driver_sql("UPDATE accounts SET name='Original'")
    with backups.staged(file) as (stage, info):
        assert info["preferences"]["currency"] == "EUR"
        assert info["accounts"] == info["transactions"] == 1
        saved = backups.replace(engine, stage, {"currency": "USD"})
    with engine.connect() as c:
        assert c.exec_driver_sql("SELECT name FROM accounts").scalar() == "Cash"
        assert c.exec_driver_sql("SELECT count(*) FROM net_worth_history").scalar() == (
            3 if complete else 0
        )
        assert c.exec_driver_sql("SELECT count(*) FROM crypto_history").scalar() == int(complete)
        assert c.exec_driver_sql("SELECT rate FROM exchange_rate_history").scalar() == 80
    with backups.staged(base64.b64encode(Path(saved).read_bytes())) as (stage, info):
        backups.replace(engine, stage, {})
    with engine.connect() as c:
        assert c.exec_driver_sql("SELECT name FROM accounts").scalar() == "Original"
    backups.replace(engine)
    assert sum(maintenance.usage(engine)["counts"].values()) == 0


def test_atomic_failure(engine):
    data = backups.export(engine, True, {})
    with engine.begin() as c:
        c.exec_driver_sql(
            "CREATE TRIGGER reject BEFORE INSERT ON accounts BEGIN SELECT RAISE(ABORT,'fail'); END"
        )
    with backups.staged(data) as (stage, _), pytest.raises(Exception, match="fail"):
        backups.replace(engine, stage, {})
    assert maintenance.usage(engine)["counts"]["transactions"] == 1


def test_clean_keeps_lone_unknown_and_removes_duplicates(engine):
    with engine.begin() as c:
        c.exec_driver_sql(
            "INSERT INTO crypto_history(ticker,date,close_price) VALUES ('BTC','2021-01-01',500)"
        )
    with Session(engine) as db:
        maintenance.clean(db, datetime.now(UTC))
        db.commit()
    maintenance.compact(engine)
    stats = maintenance.usage(engine)
    assert stats["counts"]["crypto_history"] == 1
    assert stats["counts"]["transactions"] == 1
    assert not stats["groups"] or sum(stats["groups"].values()) == stats["total"]


def test_failed_rebuild_does_not_publish_one_interval(engine):
    from app.services.market_provider import Quote

    class Provider:
        fail = True

        def history(self, kind, names, interval, **kwargs):
            if self.fail and interval == "5m":
                return []
            stamp = datetime.now(UTC) - timedelta(days=1)
            return [
                Quote(s, stamp, stamp.date(), 100, interval, "yahoo", "auto_adjust", "USD")
                for s in names
            ]

    provider = Provider()
    with Session(engine, autoflush=False) as db:
        from app.models.equity import EquityHistory

        apply(
            db,
            Command(op="create", name="Portfolio", type="Brokerage", stocks={"ABC": [1, 100]}),
            BackgroundTasks(),
        )
        db.commit()
        with pytest.raises(ValueError, match="Incomplete"):
            maintenance.rebuild(db, provider, lambda _: None)
        assert db.query(EquityHistory).count() == 0
        provider.fail = False
        maintenance.rebuild(db, provider, lambda _: None)
        assert db.query(EquityHistory).count() == 3


def test_api_rejects_wrong_confirmation_and_bad_file(engine):
    from fastapi.testclient import TestClient

    from app.database import get_db
    from app.main import app

    def request():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = request
    try:
        client = TestClient(app)
        for operation in [
            {"action": "delete", "confirm": "Delete"},
            {"action": "restore"},
            {"action": "preview", "file": "garbage"},
            {"action": "restore", "confirm": "RESTORE", "file": "bad"},
        ]:
            assert client.post("/api/dashboard/storage", json=operation).status_code == 422
        assert maintenance.usage(engine)["counts"]["accounts"] == 1
    finally:
        app.dependency_overrides.clear()


def test_desktop_save_is_local_and_never_overwrites(tmp_path, monkeypatch):
    import asyncio

    from desktop import dispatch

    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    request = {
        "path": "/api/dashboard/download",
        "payload": {"file": "YWJj", "name": "../elsewhere"},
    }
    for _ in range(2):
        assert asyncio.run(dispatch(None, request))["status"] == 200
    copies = list((tmp_path / "Downloads").glob("*.lumen"))
    assert len(copies) == 2
    assert all(f.read_bytes() == b"abc" for f in copies)
    # Windows uses inherited ACLs and does not report Unix group/other permissions.
    if os.name == "posix":
        assert all(f.stat().st_mode & 0o077 == 0 for f in copies)


def test_restore_api_complete_and_storage_summary(engine):
    from fastapi.testclient import TestClient

    from app.database import get_db
    from app.main import app

    def request():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = request
    try:
        client = TestClient(app)

        def action(op, **params):
            res = client.post("/api/dashboard/storage", json={"action": op, **params})
            assert res.status_code == 200
            return res.json()

        copy = action("export", complete=True, preferences={"currency": "USD"})
        assert action("preview", **copy)["transactions"] == 1
        action("delete", confirm="DELETE")
        assert action("usage")["counts"]["accounts"] == 0
        result = action("restore", confirm="RESTORE", **copy)
        assert Path(result["recovery"]).exists()
        assert action("usage")["counts"]["accounts"] == 1
    finally:
        app.dependency_overrides.clear()
