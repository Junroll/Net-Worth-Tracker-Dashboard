"""Offline comparison of native closes, USD components and the first missing day."""

import json
import subprocess
import sys
import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path

from basis_reference import text
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json
from valuation_reference import FIELDS


def january(d):
    return date(2026, 1, d)


def python_case():
    prepare()
    from app.services.valuation import reconstruct

    accounts = [
        dict(
            id=i,
            key=str(i),
            type=kind,
            currency=code,
            start=str(january(1)),
            include=True,
            marks=[dict(date=str(january(1)), amount=amount)],
        )
        for i, (kind, code, amount) in enumerate(
            [("Brokerage", "USD", 121), ("Checking", "CAD", 65), ("Loan", "USD", 20)]
        )
    ]
    events = [
        dict(id=0, date=str(january(d)), type=side, internal=True, symbol="SYN", units=n, amount=v)
        for d, side, n, v in [(2, "Buy", 2, 20), (3, "Buy", 1, 16), (4, "Sell", 1, 15)]
    ]
    ledger = dict(accounts=accounts, events=events)
    prices = {("EQUITY", "SYN"): {january(d): 15 for d in (2, 9, 18)}}
    rates = {"CAD": {january(1): "1.3", january(9): "2", january(18): "1.3"}}

    def values(row, keys):
        return [text(Decimal(row[k]) / 100) for k in keys]

    def window(start, end):
        native, totals, missing = reconstruct(ledger, prices, rates, january(start), january(end))
        rows = []
        for t in totals:
            balances = [
                [a["currency"], *values(a, ("balance", "cash_balance", "invested_balance"))]
                for a in native
                if a["date"] == t["date"]
            ]
            rows.append([str(t["date"]), balances, values(t, FIELDS)])
        assert len(native) == len(rows) * 3
        return [rows, str(missing) if missing else None]

    print("HISTORY", json.dumps([window(1, 18), window(5, 10)]))


def run(args, **opts):
    output = subprocess.run(
        args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts
    )
    [line] = [s for s in output.stdout.splitlines() if s.startswith("HISTORY ")]
    return json.loads(line.removeprefix("HISTORY "))


def compare():
    with tempfile.TemporaryDirectory() as folder:
        legacy = run(
            command("history_reference.py", "child"),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )
    module = "foundation::accounts::tests::trade_cases::valuation_cases::history_cases"
    case = f"{module}::reference_history"
    native = run(
        ["cargo", "test", "--locked", "--lib", case, "--", "--exact", "--nocapture"],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(native, legacy)
    full, sliced = native
    assert_json(full[1], "2026-01-17")
    assert_json(sliced, [full[0][4:10], None])
    assert_json(full[0][3][2], ["180", "20", "160", "150", "30", "0", "30"])
    assert_json(full[0][8][2], ["162.5", "20", "142.5", "132.5", "30", "0", "30"])
    print("Matched 16 daily closes, January 17 gap and six sliced closes including a rate change.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
