"""Offline parity for persisted daily fields, dirty dates and scheduled repair."""

import json
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def python_case():
    prepare()
    from sqlalchemy.orm import Session
    from test_snapshots import post

    from app.database import engine
    from app.models.snapshots import DailyAccount, DailyWorth, Maintenance
    from app.services import snapshots
    from app.storage import initialize

    initialize(engine)
    with Session(engine, autoflush=False) as db:
        key = post(db, op="create", name="Bank", type="Checking", amount=100, day=date(2026, 1, 19))
        assert snapshots.refresh(db)
        assert snapshots.refresh(db) is None
        for d in (27, 23, 28):
            post(db, op="transaction", type="Deposit", key=key, amount=5, day=date(2026, 1, d))
        dirty = db.get(Maintenance, 1).net_worth_dirty_from
        assert snapshots.refresh(db)
    with Session(engine, autoflush=False) as db:
        values = [
            [
                str(w.date),
                a.currency,
                a.balance,
                a.cash_balance,
                a.invested_balance,
                w.total_assets,
                w.total_liabilities,
                w.net_worth,
                w.available_cash,
                w.invested,
                w.equities,
                w.crypto,
            ]
            for a, w in db.query(DailyAccount, DailyWorth)
            .join(DailyWorth, DailyWorth.date == DailyAccount.date)
            .order_by(DailyWorth.date)
        ]
        check = db.get(Maintenance, 1).next_full_reconciliation
        target = date(2026, 1, 22)
        db.get(DailyWorth, target).net_worth = 1
        db.commit()
        assert snapshots.refresh(db, check)
        changes = db.get(Maintenance, 1).discrepancies
        net = db.get(DailyWorth, target).net_worth
        print("CACHE", json.dumps([str(dirty), values, str(check), changes, net]))
    engine.dispose()


def run(args, **opts):
    result = subprocess.run(
        args, text=True, check=True, stdout=subprocess.PIPE, timeout=300, **opts
    )
    [line] = [s for s in result.stdout.splitlines() if s.startswith("CACHE ")]
    return json.loads(line.removeprefix("CACHE "))


def compare():
    with tempfile.TemporaryDirectory() as folder:
        python = run(
            command("cache_reference.py", "child"),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )
    rust = run(
        ["cargo", "test", "--locked", "--lib", "cache_cases::reference_cache", "--", "--nocapture"],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(rust, python)
    assert_json([rust[0], len(rust[1]), *rust[2:]], ["2026-01-23", 12, "2026-07-31", 1, 10000])
    print("Matched 12 persisted days, earliest edit, six-month boundary and single-row repair.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
