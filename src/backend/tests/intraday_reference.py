"""Compare actual short-window projections against offline native reads."""

import json
import subprocess
import sys
import tempfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from basis_reference import text
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def stamp(at):
    return datetime.fromisoformat(f"2026-{at}:00+00:00")


def python_case():
    prepare()
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.models.crypto import CryptoHistory
    from app.models.equity import EquityHistory
    from app.models.ledger import LedgerItemType as Kind
    from app.services.intraday import intraday, weekly

    engine = create_engine("sqlite://")
    for model in (EquityHistory, CryptoHistory):
        model.__table__.create(engine)
    with Session(engine) as db:
        for symbol, at, interval, opening, close in [
            ("SYN", "03-06T14:30", "5m", None, 10),
            ("SYN", "03-06T14:35", "5m", None, 11),
            ("SYN", "03-06T20:30", "1h", None, 12),
            ("SYN", "03-09T13:30", "1h", 13, 14),
            ("SYN", "03-09T13:30", "5m", 13, 15),
            ("ALT", "03-09T13:35", "5m", None, 20),
            ("SYN", "03-09T14:35", "5m", None, 16),
            ("SYN", "03-09T14:40", "5m", None, 17),
            ("SYN", "11-27T14:30", "1h", 91, 101),
            ("SYN", "11-27T15:30", "1h", None, 105),
            ("SYN", "11-27T17:30", "1h", None, 110),
            ("SYN", "11-27T17:35", "5m", None, 108),
            ("SYN", "11-27T17:40", "5m", None, 109),
            ("SYN", "11-27T18:05", "5m", None, 999),
        ]:
            db.add(
                EquityHistory(
                    ticker=symbol,
                    date=stamp(at),
                    interval=interval,
                    open_price=opening,
                    close_price=close,
                )
            )
        for at, interval, close in [
            ("10-25T16:00", "1h", 21),
            ("10-31T16:55", "5m", 22),
            ("10-31T17:00", "5m", 23),
            ("11-01T00:00", "5m", 24),
            ("11-01T16:00", "1h", 25),
            ("11-01T16:55", "5m", 26),
            ("11-01T17:00", "1h", 27),
        ]:
            db.add(
                CryptoHistory(ticker="COIN", date=stamp(at), interval=interval, close_price=close)
            )
        db.commit()
        conn = db.connection().connection.driver_connection
        before = conn.total_changes
        results = []
        for kind, symbols, times in [
            (
                Kind.EQUITY,
                ["SYN", "ALT"],
                ["01-02T15:00", "03-09T13:00", "03-09T14:45", "11-27T17:46", "11-28T18:00"],
            ),
            (Kind.CRYPTO, ["COIN"], ["01-02T00:00", "11-01T17:00", "11-01T17:35"]),
        ]:
            for at in times:
                for fn in (intraday, weekly):
                    window = fn(db, kind, symbols, stamp(at))
                    if window is None:
                        results.append(None)
                        continue
                    prices = {
                        key: [[ms, text(Decimal(str(price)))] for ms, price in rows]
                        for key, rows in window["prices"].items()
                    }
                    results.append([window["start"], window["end"], prices])
        assert conn.total_changes == before
    engine.dispose()
    print("INTRADAY", json.dumps(results))


def run(args, **opts):
    output = subprocess.run(
        args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts
    )
    [line] = [s for s in output.stdout.splitlines() if s.startswith("INTRADAY ")]
    return json.loads(line.removeprefix("INTRADAY "))


def compare():
    with tempfile.TemporaryDirectory() as folder:
        legacy = run(
            command("intraday_reference.py", "child"),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )
    module = "foundation::accounts::tests::trade_cases::intraday_cases"
    native = run(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            f"{module}::reference_intraday",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(native, legacy)
    assert len(native) == 16
    print("Matched 16 equity and crypto windows including exact timestamps and absent series.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
