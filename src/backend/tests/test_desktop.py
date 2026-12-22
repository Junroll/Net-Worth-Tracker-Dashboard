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


def test_desktop_migration_keeps_committed_wal_and_reopens(tmp_path):
    import sqlite3
    import subprocess
    import sys

    from app.desktop_ledger import migrate

    old = tmp_path / "networth-dev.db"
    new = tmp_path / "lumen.db"
    migrate(tmp_path)
    assert not new.exists()
    subprocess.run(
        [
            sys.executable,
            "-c",
            """
import os, sqlite3
db = sqlite3.connect('networth-dev.db')
db.execute('PRAGMA journal_mode=WAL')
db.execute('CREATE TABLE balances(amount INTEGER)')
db.execute('INSERT INTO balances VALUES (12345)')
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
    assert db.execute("SELECT amount FROM balances").fetchone() == (12345,)
    db.close()
    old.write_bytes(b"unrelated data")
    migrate(tmp_path)
    assert old.read_bytes() == b"unrelated data"
    assert new.read_bytes().startswith(b"SQLite format 3")


def test_desktop_migration_rejects_damage(tmp_path):
    import sqlite3

    import pytest

    from app.desktop_ledger import migrate

    old = tmp_path / "networth-dev.db"
    old.write_bytes(b"damaged ledger")
    with pytest.raises(sqlite3.DatabaseError):
        migrate(tmp_path)
    assert old.read_bytes() == b"damaged ledger"
    assert not (tmp_path / "lumen.db").exists()
