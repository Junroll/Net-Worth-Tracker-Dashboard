"""Subprocess boundary shared by the reference runner and the optional benchmark."""

import os
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
FIXTURE = BACKEND.parents[1] / "tests" / "reference.json"


def isolated(home):
    home.mkdir(parents=True)
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "WINDIR") if k in os.environ}
    for key in (
        "HOME",
        "USERPROFILE",
        "TMPDIR",
        "TMP",
        "TEMP",
        "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME",
        "XDG_DATA_HOME",
        "APPDATA",
        "LOCALAPPDATA",
    ):
        env[key] = str(home)
    return dict(
        env,
        TZ="UTC",
        PYTHONHASHSEED="0",
        PYTHONNOUSERSITE="1",
        PYTHON_KEYRING_BACKEND="keyring.backends.fail.KeyringBackend",
        LUMEN_DESKTOP="1",
        PYTHONPATH=str(BACKEND),
    )


def command(script, *args):
    return [sys.executable, "-W", "error", str(BACKEND / "tests" / script), *args]


def replay(folder, name):
    return subprocess.run(
        command("reference_cases.py", name),
        cwd=folder,
        env=isolated(folder / "home"),
        text=True,
        capture_output=True,
        timeout=60,
    )


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        instant = cls(2026, 1, 31, 17, tzinfo=UTC)
        return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)


def prepare(*, seeded=False):
    if hasattr(time, "tzset"):
        time.tzset()
    assert Path.home() == Path.cwd() / "home"
    assert Path("lumen.db").exists() == seeded
    from app.services import books

    # Every imported today alias and schema default calls books.today.
    books.datetime = Clock
    from app.services import alert_engine, automatic, dashboard, maintenance, market_data, snapshots

    def forbidden(*args, **kwargs):
        raise AssertionError("Unexpected provider or vault access")

    import httpx

    httpx.get = forbidden
    dashboard.datetime = snapshots.datetime = alert_engine.datetime = Clock
    market_data.backfill_symbol = lambda *_: None
    market_data.local_provider = type("Offline", (), {"history": forbidden})()
    automatic.vault = forbidden
    maintenance.after_restore = lambda _: None
    snapshots.pending.enabled = False
