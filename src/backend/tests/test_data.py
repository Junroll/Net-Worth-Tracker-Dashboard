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
    assert Path(saved).read_bytes().startswith(b"SQLite format 3")
    backups.replace(engine, saved, {})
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
    assert sum(stats["groups"].values()) == stats["total"]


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

    class FrozenClock:
        @staticmethod
        def now(tz):
            return datetime(2026, 12, 21, tzinfo=tz)

    monkeypatch.setattr("app.services.transfers.datetime", FrozenClock)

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


def test_restore_api_complete_and_storage_summary(engine, monkeypatch):
    jobs = []
    monkeypatch.setattr(maintenance, "start", lambda db, action: jobs.append((db, action)))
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
        assert jobs == [(engine, "backfill")]
        assert Path(result["recovery"]).exists()
        assert action("usage")["counts"]["accounts"] == 1
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("kind", ["standard", "complete"])
def test_legacy_and_v2(engine, kind, monkeypatch):
    import base64
    import gzip
    import json
    from contextlib import closing

    from app.services import archive, portable

    meta = {
        "format": "Lumen",
        "version": 1,
        "created": datetime.now(UTC).isoformat(),
        "preferences": {},
        "kind": kind,
    }
    with closing(engine.raw_connection()) as raw:
        db = raw.driver_connection
        if kind == "complete":
            meta["tables"] = {
                name: db.execute(f"SELECT {','.join(cols)} FROM {name}").fetchall()
                for name, cols in backups.columns().items()
            }
        else:
            meta["ledger"] = portable.export_snapshot(db)
    legacy = base64.b64encode(gzip.compress(json.dumps(meta).encode()))
    with backups.staged(legacy) as (_, info):
        assert info["transactions"] == 1 and info["kind"] == kind
    monkeypatch.setattr(backups, "LIMIT", 1)
    data = backups.export(engine, kind == "complete", {})
    assert base64.b64decode(data).startswith(archive.MAGIC)
    with backups.staged(data) as (path, info):
        assert info["accounts"] == 1
        assert backups.replace(engine, path, {}).endswith(".sqlite")
    with pytest.raises(EOFError), backups.staged(base64.b64encode(base64.b64decode(data)[:-5])):
        pass


def test_cancel_restore_rolls_back(engine):
    from app.services.archive import BackupError

    def cancel(label, percent):
        if percent >= 60:
            raise BackupError("Cancelled")

    data = backups.export(engine, True, {})
    with engine.begin() as db:
        db.exec_driver_sql("UPDATE accounts SET name='Keep me'")
    with backups.staged(data) as (path, _), pytest.raises(BackupError):
        backups.replace(engine, path, {}, cancel)
    with engine.connect() as db:
        assert db.exec_driver_sql("SELECT name FROM accounts").scalar() == "Keep me"


def test_transfer_streaming_and_cleanup(engine, monkeypatch, tmp_path):
    import base64
    import time

    from app.routes.storage import Operation, exclusive
    from app.services import archive, transfers

    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(transfers, "CHUNK", 512)

    def call(step, token="", **params):
        return transfers.transfer(
            engine, Operation(action="transfer", step=step, token=token, **params), exclusive
        )

    def wait(token, expected):
        for _ in range(500):
            state = call("status", token)
            if state["phase"] != "working":
                assert state["phase"] == expected, state
                return state
            time.sleep(0.02)
        pytest.fail("transfer stalled")

    token = call("export", complete=True)["token"]
    root = transfers.jobs[token].root
    try:
        size = wait(token, "download")["size"]
        assert size > 512
        offset = 0
        while offset < size:
            piece = call("read", token, offset=offset)["file"]
            payload = dict(file=piece, offset=offset, token=token, last=offset + 512 >= size)
            result = transfers.desktop_save(payload)
            offset += len(base64.b64decode(piece))
        data = (tmp_path / "Downloads" / result["name"]).read_bytes()
        assert len(data) == size and data.startswith(archive.MAGIC)
    finally:
        call("cancel", token)
    assert not root.exists()
    token = call("upload", size=len(data))["token"]
    try:
        for i in range(0, size, 512):
            call("append", token, file=base64.b64encode(data[i : i + 512]).decode(), offset=i)
        with pytest.raises(archive.BackupError):
            call("append", token, file="YWJj", offset=0)
        call("inspect", token)
        assert wait(token, "preview")["info"]["transactions"] == 1
        with pytest.raises(archive.BackupError):
            call("restore", token, confirm="")
        jobs = []
        monkeypatch.setattr(maintenance, "start", lambda db, action: jobs.append((db, action)))
        call("restore", token, confirm="RESTORE")
        saved = wait(token, "done")["recovery"]
        assert jobs == [(engine, "backfill")]
    finally:
        call("cancel", token)
    token = call("recover", recovery=Path(saved).name)["token"]
    try:
        assert wait(token, "preview")["info"]["transactions"] == 1
    finally:
        call("cancel", token)
    monkeypatch.setattr(archive.shutil, "disk_usage", lambda _: type("Usage", (), {"free": 0}))
    with pytest.raises(archive.BackupError, match="disk space"):
        call("export")


def scheduled(engine, tmp_path):
    from app.services.automatic import Automatic

    auto = Automatic(engine)
    auto.command({"action": "folder"}, tmp_path)
    auto.command(
        dict(
            action="configure",
            enabled=True,
            hours=24,
            keep=1,
            complete=False,
            preferences={"currency": "USD"},
            useSelection=True,
        )
    )
    assert not auto.status()["history"]  # Startup refresh hasn't finished.
    return auto


def test_rotation_preserves_manual_and_previous_ledgers(engine, tmp_path, monkeypatch):
    from app.services import automatic

    auto = scheduled(engine, tmp_path)
    monkeypatch.setattr(automatic, "manager", auto)
    manual = tmp_path / "My backup.lumen"
    manual.write_bytes(b"manual")
    auto.snapshot(False)
    first = tmp_path / auto.status()["history"][0]["name"]
    auto.snapshot(False)
    assert first.exists() and len(auto.status()["history"]) == 1
    with engine.begin() as conn:
        conn.exec_driver_sql("UPDATE accounts SET name='Updated'")
    auto.snapshot(False)
    saved = tmp_path / auto.status()["history"][0]["name"]
    assert saved.exists() and not first.exists()
    auto.verified(False)
    assert not auto.command({"action": "now"})["running"]
    auto.verified(True)
    assert not auto.status()["paused"]
    with backups.staged(base64.b64encode(saved.read_bytes())) as (stage, _):
        backups.replace(engine, stage, {})
    assert auto.status()["history"][0]["previous"]
    auto.snapshot(False)
    assert saved.exists() and len(auto.status()["history"]) == 2
    backups.replace(engine)
    assert not automatic.Automatic(engine).status()["enabled"]
    assert saved.exists() and manual.read_bytes() == b"manual"


def test_missing_vault_and_failed_publish_preserve_previous(engine, tmp_path, monkeypatch):
    from app.services import automatic

    auto = scheduled(engine, tmp_path)
    auto.snapshot(False)
    old = auto.status()["history"]
    auto.commit(secret="unavailable")

    class Locked:
        def get_password(self, *_):
            return None

    monkeypatch.setattr(automatic, "vault", Locked)
    with pytest.raises(ValueError, match="credential"):
        auto.snapshot(True)
    auto.commit(secret="")
    monkeypatch.setattr(automatic, "publish", lambda *a: (_ for _ in ()).throw(OSError()))
    with pytest.raises(OSError):
        auto.snapshot(True)
    assert auto.status()["history"] == old
    assert (tmp_path / old[0]["name"]).is_file()


def test_encrypted_automatic_frames(tmp_path):
    import hashlib

    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    from app.services.automatic import CHUNK, publish

    plain = tmp_path / "source"
    plain.write_bytes(os.urandom(CHUNK + 23))
    output = tmp_path / "protected.lumen"
    publish(plain, output, "passphrase")
    data = output.read_bytes()
    assert data[:8] == b"LUMEN02!"
    key = hashlib.pbkdf2_hmac("sha256", b"passphrase", data[8:24], 600000, 32)
    cipher = AESGCM(key)
    chunks = [data[32 : 48 + CHUNK], data[48 + CHUNK :]]
    result = b"".join(
        cipher.decrypt(data[24:32] + i.to_bytes(4, "big"), chunk, data[:32] + bytes([i]))
        for i, chunk in enumerate(chunks)
    )
    assert result == plain.read_bytes()


def test_safety_copies(engine, tmp_path, monkeypatch):
    from app.services import automatic

    monkeypatch.setattr(automatic, "manager", scheduled(engine, tmp_path))
    for reason in ("account-delete", "optimize"):
        backups.checkpoint(engine, reason)
    assert len(backups.recovery_files(engine)) == 2


def test_storage_without_dbstat(engine, monkeypatch):
    from sqlalchemy.exc import OperationalError

    def unavailable(conn):
        raise OperationalError(None, None, Exception("no such table: dbstat"))

    before = maintenance.usage(engine)
    monkeypatch.setattr(maintenance, "_table_sizes", unavailable)
    stats = maintenance.usage(engine)
    assert stats["estimated"] is True
    assert stats["total"] == before["total"]
    assert stats["counts"] == before["counts"]
    assert stats["groups"]["Unused space"] == before["free"]
    assert sum(stats["groups"].values()) == stats["total"]
    for name in ("Crypto", "Exchange rates", "Balance history", "Ledger & system"):
        assert stats["groups"][name] > 0


@pytest.mark.parametrize("complete", [False, True])
def test_lab_restore_and_independent_rotation(engine, tmp_path, monkeypatch, complete):
    from app.services import automatic

    prod = scheduled(engine, tmp_path)
    prod.snapshot(True)
    original = tmp_path / prod.status()["history"][0]["name"]
    original_bytes = original.read_bytes()
    exported = backups.export(engine, complete, {"currency": "USD"})
    folder = tmp_path / "app.lumen.lab"
    folder.mkdir()
    other = create_engine(f"sqlite:///{folder / 'lumen.db'}")
    initialize(other)
    vault_calls = []

    class Store:
        def set_password(self, service, key, value):
            vault_calls.append(service)

        def get_password(self, service, key):
            vault_calls.append(service)
            return "fixture"

    monkeypatch.setattr(automatic, "vault", Store)
    try:
        # Even an out-of-band copy of the production policy cannot authorize Lab.
        (folder / "automatic.json").write_bytes(prod.path.read_bytes())
        lab = automatic.Automatic(other, identifier=folder.name, lab=True)
        monkeypatch.setattr(automatic, "manager", lab)
        assert not lab.status()["enabled"] and not lab.status()["history"]
        with backups.staged(exported) as (stage, _):
            recovery = backups.replace(other, stage, {})
        assert Path(recovery).parent == folder / ".lumen-recovery"
        assert not lab.status()["folder"] and not lab.status()["protected"]
        assert not lab.status()["enabled"]
        lab.command({"action": "folder"}, tmp_path)
        lab.command(dict(
            action="configure", enabled=True, hours=24, keep=1, complete=complete,
            protected=True, password="fixture", useSelection=True, preferences={"currency": "USD"},
        ))
        lab.snapshot(True)
        lab.snapshot(True)
        reopened = automatic.Automatic(other, identifier=folder.name, lab=True)
        assert reopened.status()["enabled"] and len(reopened.status()["history"]) == 1
        assert reopened.status()["history"][0]["name"].startswith("Lumen-Lab-auto-")
        assert set(vault_calls) == {"app.lumen.lab.backups"}
        assert prod.service == "app.lumen.local.backups"
        assert original.read_bytes() == original_bytes
        with pytest.raises(ValueError):
            reopened.command({"action": "delete", "id": prod.status()["history"][0]["id"]})
    finally:
        other.dispose()
