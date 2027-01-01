"""Isolated current investment report and completed-day replay with local market rows."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
from datetime import date, datetime
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

from basis_reference import text
from reference_env import BACKEND, Clock, command, isolated, prepare
from reference_json import assert_json

FIELDS = (
    "total_assets",
    "total_liabilities",
    "net_worth",
    "available_cash",
    "equities",
    "crypto",
    "invested",
)


def exact_fx(currency):
    def rounded(cents):
        q, r = divmod(abs(cents.numerator), cents.denominator)
        q += 2 * r >= cents.denominator
        return text(Decimal(-q if cents < 0 else q) / 100)

    assets = Fraction(50005) / Fraction("1.36")
    debt = (
        Fraction(20000) / Fraction("1.36")
        if currency == "CAD"
        else Fraction(10000) / Fraction("0.68")
    )
    return [rounded(assets), rounded(debt), rounded(assets - debt), rounded(assets), "0", "0", "0"]


def python_case(currency=None):
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.local import CURRENT_USER_ID
    from app.main import app
    from app.models.equity import EquityHistory
    from app.models.fx import Rate
    from app.models.ledger import LedgerItemType
    from app.services import dashboard, history, snapshots, valuation

    storage.initialize(engine)
    with closing(TestClient(app)) as client:

        def post(**fields):
            return client.post("/api/dashboard", json=fields).raise_for_status().json()

        if currency:
            for name, kind, code, amount in [
                ("A", "Checking", "CAD", 100),
                ("B", "Checking", "CAD", 400.05),
                ("Debt", "Loan", currency, 200 if currency == "CAD" else 100),
            ]:
                post(
                    op="create",
                    type=kind,
                    name=name,
                    currency=code,
                    day="2026-01-01",
                    amount=amount,
                )
        else:
            fund = post(op="create", type="Brokerage", day="2026-01-01", amount=121, name="Fund")
            for d, side, units, price in [(2, "Buy", 2, 10), (3, "Buy", 1, 16), (4, "Sell", 1, 15)]:
                post(
                    op="transaction",
                    key=fund["key"],
                    type=side,
                    symbol="SYN",
                    internal=True,
                    units=units,
                    price=price,
                    amount=units * price,
                    day=f"2026-01-{d:02}",
                )
            post(
                op="create",
                type="Checking",
                name="Bank",
                currency="CAD",
                day="2026-01-01",
                amount=65,
            )
            post(op="create", type="Loan", name="Debt", day="2026-01-01", amount=20)
    with Session(engine) as db:
        if currency:
            db.add(Rate(currency="CAD", date=date(2026, 1, 5), rate=1.36))
            if currency == "GBP":
                db.add(Rate(currency="GBP", date=date(2026, 1, 5), rate=0.68))
        else:
            for d in (9, 18):
                db.add(
                    EquityHistory(
                        ticker="SYN",
                        date=datetime(2026, 1, d),
                        interval="1d",
                        trading_date=date(2026, 1, d),
                        close_price=15,
                    )
                )
            db.add(Rate(currency="CAD", date=date(2026, 1, 9), rate=1.3))
            db.add(Rate(currency="CAD", date=date(2026, 1, 26), rate=1.3))
            db.add(Rate(currency="CAD", date=date(2026, 2, 1), rate=2))
        db.commit()

    def projection():
        with Session(engine) as db, patch.object(history, "datetime", Clock):
            conn = db.connection().connection.driver_connection
            before = conn.total_changes
            if currency:
                at = date(2026, 1, 5)
                ledger = dashboard.snapshot(db, ledger_only=True)
                prices, rates = snapshots.inputs(db, at, at)
                _, [row], missing = valuation.reconstruct(ledger, prices, rates, at, at)
                assert missing is None and conn.total_changes == before
                return [text(Decimal(row[k]) / 100) for k in FIELDS]
            with patch.object(history, "float", lambda x: x, create=True):
                report = history.investments(db, CURRENT_USER_ID, LedgerItemType.EQUITY, "1M")
            [h] = report["holdings"]
            assert h["pnl"] == h["unrealized_pnl"]
            ledger = dashboard.snapshot(db, ledger_only=True)
            prices, rates = snapshots.inputs(db, date(2026, 1, 8), date(2026, 1, 26))
            days = []
            for d in (8, 9, 11, 16, 17, 18, 26):
                at = date(2026, 1, d)
                _, totals, missing = valuation.reconstruct(ledger, prices, rates, at, at)
                quote = valuation.lookup(prices["EQUITY", "SYN"], at)
                fx = valuation.lookup(rates["CAD"], at)
                amounts = None
                if missing is None:
                    amounts = [text(Decimal(totals[0][k]) / 100) for k in FIELDS]
                else:
                    assert missing == at and not totals
                days.append([quote is not None, fx is not None, amounts])
            assert conn.total_changes == before
            return {
                "holding": [
                    text(h[k])
                    for k in (
                        "quantity",
                        "current_price",
                        "value",
                        "cost_basis",
                        "purchase_price",
                        "realized_pnl",
                        "net_invested",
                        "pnl",
                        "pnl_pct",
                    )
                ],
                "summary": [
                    text(report["summary"][k])
                    for k in (
                        "total_value",
                        "cost_basis",
                        "realized_pnl",
                        "net_invested",
                        "total_pnl",
                    )
                ],
                "review": h["needs_review"],
                "quoted": report["summary"]["last_updated"] is not None,
                "days": days,
            }

    first = projection()
    engine.dispose()
    storage.initialize(engine)
    reopened = projection()
    engine.dispose()
    assert_json(reopened, first)
    print("VALUATION", json.dumps(reopened))


def run(args, **opts):
    out = subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts)
    [line] = [s for s in out.stdout.splitlines() if s.startswith("VALUATION ")]
    return json.loads(line.removeprefix("VALUATION "))


def legacy_case(*args):
    with tempfile.TemporaryDirectory() as folder:
        return run(
            command("valuation_reference.py", "child", *args),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )


def compare():
    currencies = ("CAD", "GBP")
    legacy = legacy_case()
    legacy["fx"] = [legacy_case(c) for c in currencies]
    case = "foundation::accounts::tests::trade_cases::valuation_cases::reference_valuation"
    native = run(
        ["cargo", "test", "--locked", "--lib", case, "--", "--exact", "--nocapture"],
        cwd=BACKEND.parent / "lumen-core",
    )
    valid = [True, True, ["180", "20", "160", "150", "30", "0", "30"]]
    missing = [False, False, None]
    expected = {
        "fx": [exact_fx(c) for c in currencies],
        "holding": ["2", "15", "30", "24", "12", "3", "21", "6", "25"],
        "summary": ["30", "24", "3", "21", "6"],
        "review": False,
        "quoted": True,
        "days": [missing, valid, valid, valid, missing, [True, False, None], [False, True, None]],
    }
    assert_json(legacy, expected)
    assert_json(native, expected)
    assert_json(native, legacy)
    print("Matched investment report and seven dated checkpoints and both FX ties across reopen.")


if __name__ == "__main__":
    if sys.argv[1:2] == ["child"]:
        python_case(*sys.argv[2:])
    else:
        compare()
