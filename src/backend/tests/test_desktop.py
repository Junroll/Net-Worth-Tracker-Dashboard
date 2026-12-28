import asyncio

import httpx

from desktop import dispatch


def test_desktop_transport_limits_requests_and_preserves_status():
    requests = []

    def handle(request):
        requests.append((request.method, request.url.path, request.url.query))
        return httpx.Response(204)

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handle), base_url="http://local"
        ) as client:
            assert await dispatch(client, {"path": "/api/dashboard?since_quotes=7"}) == {
                "status": 204,
                "body": "",
            }
            await dispatch(client, {"path": "/api/dashboard/goals", "payload": {}})
            for path in ("/api/ledger", "https://other.invalid/api/dashboard"):
                assert (await dispatch(client, {"path": path}))["status"] == 404

    asyncio.run(run())
    assert requests == [
        ("GET", "/api/dashboard", b"since_quotes=7"),
        ("POST", "/api/dashboard/goals", b""),
    ]


def test_no_provider_imports_on_startup():
    import subprocess
    import sys

    subprocess.run(
        [
            sys.executable,
            "-c",
            "import app.main, sys; assert not {'pandas','yfinance'} & sys.modules.keys()",
        ],
        check=True,
    )


def migrate(directory):
    from app.migrations.access import reserve
    from app.storage import open_file

    with reserve(directory / "lumen.db"):
        open_file(directory / "lumen.db", production=True)


def test_desktop_migration_keeps_committed_wal_and_reopens(tmp_path):
    import sqlite3
    import subprocess
    import sys

    import pytest
    from legacy_writer import write

    old = tmp_path / "networth-dev.db"
    new = tmp_path / "lumen.db"

    write(old)
    subprocess.run(
        [
            sys.executable,
            "-c",
            """
import os, sqlite3
db = sqlite3.connect('networth-dev.db')
db.execute('PRAGMA journal_mode=WAL')
db.execute('INSERT INTO users(id) VALUES (1)')
db.execute("INSERT INTO exchange_rate_history VALUES ('JPY','2020-02-01',12345)")
db.commit()
os._exit(0)
""",
        ],
        cwd=tmp_path,
        check=True,
    )
    assert (tmp_path / "networth-dev.db-wal").stat().st_size
    migrate(tmp_path)
    assert new.exists() and not old.exists()
    migrate(tmp_path)
    db = sqlite3.connect(new)
    assert db.execute("SELECT rate FROM exchange_rate_history").fetchone() == (12345,)
    (copy,) = tmp_path.glob(".lumen-upgrades/*/verified.sqlite")
    saved = sqlite3.connect(copy)
    assert saved.execute("SELECT rate FROM exchange_rate_history").fetchone() == (12345,)
    saved.close()
    db.close()
    old.write_bytes(b"unrelated data")
    with pytest.raises(RuntimeError):
        migrate(tmp_path)
    assert old.read_bytes() == b"unrelated data"
    assert new.read_bytes().startswith(b"SQLite format 3")


def test_desktop_migration_rejects_damage(tmp_path):
    import pytest

    old = tmp_path / "networth-dev.db"
    old.write_bytes(b"damaged ledger")
    with pytest.raises(RuntimeError):
        migrate(tmp_path)
    assert old.read_bytes() == b"damaged ledger"
    assert not (tmp_path / "lumen.db").exists()


def test_lab_rejects_foreign_profile_legacy_discovery_and_links(tmp_path, monkeypatch):
    import sys
    import tempfile

    import pytest

    from app.desktop_ledger import prepare

    production = tmp_path / "app.lumen.local"
    lab = tmp_path / "app.lumen.lab"
    production.mkdir()
    lab.mkdir()
    original = production / "lumen.db"
    original.write_bytes(b"production sentinel")
    legacy = lab / "networth-dev.db"
    legacy.write_bytes(b"legacy sentinel")
    monkeypatch.setattr(sys, "_lumen_identity", (lab.name, True), raising=False)
    monkeypatch.setenv("LUMEN_EDITION", "production")
    monkeypatch.setattr(tempfile, "tempdir", None)
    with pytest.raises(RuntimeError):
        prepare(production)
    assert prepare(lab) == (lab.name, True)
    assert tempfile.gettempdir() == str(lab / "temp")
    assert not (lab / "lumen.db").exists()
    assert legacy.read_bytes() == b"legacy sentinel"
    (lab / "lumen.db").hardlink_to(original)
    with pytest.raises(RuntimeError):
        prepare(lab)
    assert original.read_bytes() == b"production sentinel"
