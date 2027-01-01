"""Compare precise Book checkpoints and per-holding reporting before float conversion."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def text(n):
    s = format(n, "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def python_case():
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.local import CURRENT_USER_ID
    from app.main import app
    from app.models.ledger import LedgerItemType
    from app.models.transaction import TradeType, Transaction
    from app.services import books, dashboard, history

    # signed() negates outside Book.apply's local context. Pin this exception
    # independently, never treat the residual as an acceptable Rust result.
    q = Decimal("1.0000000000000000000000000001")
    legacy = books.replay(
        Transaction(trade_type=s, shares=q, price=1) for s in (TradeType.BUY, TradeType.SELL)
    )
    assert legacy.units == legacy.basis == legacy.net_invested == Decimal("1e-28")

    edge = "8.0399999999999999999999999999999999999999"
    tx = Transaction(trade_type=TradeType.BUY, shares=Decimal("0.125"), price=Decimal(edge))
    assert books.trade_amount(tx.shares, tx.price) == Decimal("1.01")
    assert books.money(books.replay([tx]).basis) == Decimal("1.00")

    storage.initialize(engine)
    keys = []
    with closing(TestClient(app)) as client:

        def post(**fields):
            return client.post("/api/dashboard", json=fields).raise_for_status().json()

        for name, orders in [
            ("Fund", [("2", "10"), ("1", "16"), ("-1", "15"), ("-2", "14"), ("0.5", "20")]),
            ("Tie", [("0.125", "8.04"), ("-0.125", "8")]),
            ("Thirds", [("2", "10"), ("1", "11"), ("-1", "11"), ("-1", "9")]),
        ]:
            key = post(op="create", name=name, type="Brokerage", amount=100, day="2026-01-01")[
                "key"
            ]
            keys.append(key)
            for day, (signed, price) in enumerate(orders, 2):
                units = signed.lstrip("-")
                post(
                    op="transaction",
                    key=key,
                    day=f"2026-01-{day:02}",
                    symbol="SYN",
                    internal=True,
                    type="Sell" if signed.startswith("-") else "Buy",
                    units=units,
                    price=price,
                    amount=str(books.trade_amount(units, price)),
                )

    def projection():
        rows = []
        with Session(engine) as db, patch.object(history, "float", lambda n: n, create=True):
            connection = db.connection().connection.driver_connection
            before = connection.total_changes
            report = history.investments(db, CURRENT_USER_ID, LedgerItemType.EQUITY, "1M")
            holdings = {h["id"]: h for h in report["holdings"]}
            groups = dashboard.groups(db)[1]
            for key in keys:
                _, item = groups[key]
                book = books.Book()
                for tx in books.history_for(db, [item.id])[item.id]:
                    book.apply(tx)
                    precise = [
                        book.units,
                        book.basis,
                        book.average,
                        book.realized,
                        book.net_invested,
                    ]
                    rounded = [
                        books.money(n) for n in (book.basis, book.realized, book.net_invested)
                    ]
                    rows.append([*map(text, precise + rounded), book.shortfall])
                h = holdings[item.id]
                assert h["purchase_price"] == book.average and h["needs_review"] is book.shortfall
                assert [h[k] for k in ("cost_basis", "realized_pnl", "net_invested")] == rounded
            assert connection.total_changes == before
        return rows

    before = projection()
    engine.dispose()
    storage.initialize(engine)
    reopened = projection()
    engine.dispose()
    assert_json(reopened, before)
    print("BASIS", json.dumps(reopened))


def run(args, **opts):
    out = subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts)
    [line] = [s for s in out.stdout.splitlines() if s.startswith("BASIS ")]
    return json.loads(line.removeprefix("BASIS "))


def compare():
    # units, basis, reported average, realized, net, three monetary outputs, shortfall
    third = "10." + "3" * 26
    gain = "0." + "6" * 61 + "7"
    expected = [
        ["2", "20", "10", "0", "20", "20", "0", "20", False],
        ["3", "36", "12", "0", "36", "36", "0", "36", False],
        ["2", "24", "12", "3", "21", "24", "3", "21", False],
        ["0", "0", "0", "7", "-7", "0", "7", "-7", False],
        ["0.5", "10", "20", "7", "3", "10", "7", "3", False],
        ["0.125", "1.005", "8.04", "0", "1.005", "1.01", "0", "1.01", False],
        ["0", "0", "0", "-0.005", "0.005", "0", "-0.01", "0.01", False],
        ["2", "20", "10", "0", "20", "20", "0", "20", False],
        ["3", "31", third, "0", "31", "31", "0", "31", False],
        ["2", "20." + "6" * 61 + "7", third, gain, "20", "20.67", "0.67", "20", False],
        ["1", "10." + "3" * 62, third, "-" + gain, "11", "10.33", "-0.67", "11", False],
    ]
    with tempfile.TemporaryDirectory() as folder:
        legacy = run(
            command("basis_reference.py", "child"), cwd=folder, env=isolated(Path(folder) / "home")
        )
    case = "foundation::accounts::tests::trade_cases::basis_cases::reference_basis"
    native = run(
        ["cargo", "test", "--locked", "--lib", case, "--", "--exact", "--nocapture"],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(legacy, expected)
    assert_json(native, expected)
    assert_json(native, legacy)
    print("Matched 11 investment checkpoints across three reopened holdings.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
