"""Independent, reopened dashboard and Rust projections for a funded round trip."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
from decimal import Decimal
from pathlib import Path

from cash_reference import minor
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def python_case():
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.main import app
    from app.services import books, dashboard

    storage.initialize(engine)
    url = "/api/dashboard"
    with closing(TestClient(app)) as client:
        key = (
            client.post(
                url,
                json=dict(op="create", name="Fund", type="Brokerage", amount=100, day="2026-01-01"),
            )
            .raise_for_status()
            .json()["key"]
        )

        def order(side, day, units, price, amount):
            return client.post(
                url,
                json=dict(
                    op="transaction",
                    key=key,
                    type=side,
                    day=day,
                    symbol="SYN",
                    internal=True,
                    units=units,
                    price=price,
                    amount=amount,
                    note="order",
                ),
            )

        order("Buy", "2026-01-05", "0.5", "20.10", "10.05").raise_for_status()
        with Session(engine) as db:
            cash, _ = dashboard.groups(db)[1][key]
            assert minor(cash.value) == "8995"
        order("Sell", "2026-01-06", "0.2", "25", "5").raise_for_status()
        refused = []
        for name, units, total, detail in [
            ("total", "0.2", "5.01", "Units and price do not match the total."),
            ("units", "0.4", "10", "This change would sell more units than you owned on that date"),
        ]:
            response = order("Sell", "2026-01-06", units, "25", total)
            assert response.status_code == 409 and response.json()["detail"] == detail
            refused.append(name)
        engine.dispose()
        storage.initialize(engine)
        events = client.get(url).raise_for_status().json()["events"]

    visible = {e["key"]: e for e in events}
    with Session(engine) as db:
        cash, market = dashboard.groups(db)[1][key]
        histories = books.history_for(db, [cash.id, market.id])
        assert len(histories[cash.id]) == 3
        assert len({p.link_id for p in histories[market.id]}) == 2
        trades = []
        for p in histories[market.id]:
            assert p.link_id
            [c] = [leg for leg in histories[cash.id] if leg.link_id == p.link_id]
            assert c.date == p.date and p.id < c.id and not dashboard.can_classify(c, cash)
            e = visible[f"t{p.id}"]
            assert "other" not in e and e["canClassify"] is False
            assert minor(e["amount"]) == minor(c.shares)
            assert Decimal(str(e["units"])) == p.shares and Decimal(str(e["price"])) == p.price
            trades.append(
                [
                    str(p.date),
                    p.trade_type.value,
                    str(p.shares.normalize()),
                    str(p.price.normalize()),
                    e["note"],
                    f"t{p.id}" in visible,
                    c.trade_type.value,
                    minor(books.signed(c)),
                    f"t{c.id}" in visible,
                    e["internal"],
                ]
            )
        result = dict(
            symbol=market.attributes["ticker"],
            kind=market.category.value,
            quantity=str(market.attributes["holdings"]),
            cash=minor(cash.value),
            visible=[e["type"].upper() for e in events],
            trades=trades,
            refused=refused,
        )
    with closing(TestClient(app)) as client:
        orders = {e["type"]: e["key"] for e in events}

        def remove(side):
            return client.post(url, json=dict(op="delete", key=orders[side]))

        failure = remove("Buy")
        assert failure.status_code == 409
        assert (
            failure.json()["detail"]
            == "This change would sell more units than you owned on that date"
        )
        refused.append("remove buy")
        result["reversed"] = []
        for side in ("Sell", "Buy"):
            remove(side).raise_for_status()
            engine.dispose()
            storage.initialize(engine)
            shown = client.get(url).raise_for_status().json()["events"]
            with Session(engine) as db:
                cash, *positions = dashboard.groups(db)[1][key]
                units = str(positions[0].attributes["holdings"]) if positions else False
                result["reversed"].append([minor(cash.value), units, len(shown)])
    engine.dispose()
    print("TRADES", json.dumps(result))


def projection(args, **opts):
    out = subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts)
    [row] = [line for line in out.stdout.splitlines() if line.startswith("TRADES ")]
    return json.loads(row.removeprefix("TRADES "))


def compare():
    expected = dict(
        symbol="SYN",
        kind="EQUITY",
        quantity="0.3",
        cash="9495",
        visible=["DEPOSIT", "BUY", "SELL"],
        refused=["total", "units", "remove buy"],
        reversed=[["8995", "0.5", 2], ["10000", False, 1]],
        trades=[
            ["2026-01-05", "BUY", "0.5", "20.1", "order", True, "WITHDRAW", "-1005", False, True],
            ["2026-01-06", "SELL", "0.2", "25", "order", True, "DEPOSIT", "500", False, True],
        ],
    )
    with tempfile.TemporaryDirectory() as folder:
        legacy = projection(
            command("trade_reference.py", "child"), cwd=folder, env=isolated(Path(folder) / "home")
        )
    native = projection(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            "foundation::accounts::tests::trade_cases::reference_trades",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(legacy, expected)
    assert_json(native, expected)
    assert_json(native, legacy)
    print("Matched reopened SYN units, cash, both pairs, reversals and three refusals.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
