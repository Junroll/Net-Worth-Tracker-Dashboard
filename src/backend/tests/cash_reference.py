"""Compare reopened cash projections, preserving chronology and optional keys."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
from decimal import Decimal
from pathlib import Path

from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def minor(value):
    if value is None:
        return None
    n = Decimal(str(value)) * 100
    assert n == int(n)
    return str(int(n))


def python_case(*, archived=False, reverse=False):
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.main import app
    from app.models.transaction import Transaction
    from app.services import books, buckets, dashboard

    storage.initialize(engine)
    url = "/api/dashboard"
    with closing(TestClient(app)) as client:

        def post(**payload):
            return client.post(url, json=payload).raise_for_status().json()["key"]

        if archived:
            key = post(
                op="create",
                type="Checking",
                day="2026-01-01",
                name="History",
                amount=0,
                currency="USD",
            )
            post(op="bucket", key=key, action="create", name="Trip", day="2026-01-05", amount=0)
            post(
                op="transaction",
                key=key,
                type="Deposit",
                day="2026-01-05",
                amount=5,
                note="birthday",
                parts=[[1, 300], [0, 200]],
            )
            post(op="archive_account", key=key, closed=True)
            before = client.get(url).raise_for_status().json()
            [original] = before["events"]
            assert original["canClassify"] is True and original["type"] == "Deposit"
            response = client.post(url, json=dict(op="classify", key=original["key"], type="Gift"))
            assert response.status_code == 200
            engine.dispose()
            storage.initialize(engine)
            after = client.get(url).raise_for_status().json()
            [account] = after["accounts"]
            [event] = after["events"]
            assert account["closed"] == before["accounts"][0]["closed"]
            assert_json(event, {**original, "type": "Gift"})
            with Session(engine) as db:
                [h] = dashboard.groups(db)[1][key]
                balance = minor(h.value)
            engine.dispose()
            event.pop("key")
            event["amount"] = minor(event["amount"])
            event["parts"] = [[k, str(n)] for k, n in event["parts"]]
            print("CASH", json.dumps(dict(closed=account["closed"], balance=balance, event=event)))
            return

        a, b, c = [
            post(
                op="create",
                type="Checking",
                day="2026-01-01",
                name=name,
                amount=value,
                currency=currency,
            )
            for name, value, currency in [
                ("Bank", 500, "USD"),
                ("Travel", 10, "CAD"),
                ("Other", 0, "USD"),
            ]
        ]
        for key, amount in [(a, 100), (b, 0)]:
            post(
                op="bucket", key=key, action="create", day="2026-01-05", name="Trip", amount=amount
            )
        post(
            op="transaction",
            key=a,
            type="Transfer",
            other=b,
            day="2026-01-07",
            amount=25,
            received=50,
            note="trip",
            parts=[[1, -2000], [0, -500]],
            otherParts=[[1, 3500], [0, 1500]],
        )
        if reverse:

            def snapshot():
                engine.dispose()
                storage.initialize(engine)
                state = client.get(url).raise_for_status().json()
                with Session(engine) as db:
                    _, meta = dashboard.settings(db)
                    _, groups = dashboard.groups(db)
                    rows = []
                    for key in (a, b):
                        [h] = groups[key]
                        split = buckets.replay(db, meta, h, meta[key]["buckets"])
                        rows.append([minor(h.value), str(split[0]), str(split[1])])
                    rows.append([db.query(Transaction).count(), len(state["events"])])
                return rows

            before = snapshot()
            post(op="transaction", key=b, type="Withdraw", day="2026-01-08", amount=20)
            post(op="transaction", key=b, type="Deposit", day="2026-01-09", amount=20)
            post(op="archive_account", key=b, closed=True)
            events = client.get(url).raise_for_status().json()["events"]
            keys = {e["date"]: e["key"] for e in events}
            res = client.post(url, json=dict(op="delete", key=keys["2026-01-07"]))
            assert res.status_code == 409
            assert res.json()["detail"] == "Insufficient cash at the end of 2026-01-08"
            for day in ("2026-01-08", "2026-01-09", "2026-01-07"):
                post(op="delete", key=keys[day])
            after = snapshot()
            engine.dispose()
            print("CASH", json.dumps(dict(before=before, after=after, shortfall=True)))
            return
        post(op="transaction", key=a, type="Transfer", other=c, day="2026-01-08", amount=40)
        post(
            op="transaction",
            key=a,
            type="Deposit",
            day="2026-01-05",
            amount=7,
            parts=[[0, 100], [1, 600]],
        )
        post(op="transaction", key=a, type="Withdraw", day="2026-01-09", amount=12)
        post(op="transaction", key=a, type="Valuation", day="2026-01-06", amount=490)
        res = client.post(
            url,
            json=dict(
                op="transaction",
                key=a,
                type="Withdraw",
                day="2026-01-10",
                amount=87,
                parts=[[1, -8700]],
            ),
        )
        assert res.status_code == 409
        assert res.json()["detail"] == "Trip is short by 1.00 on 2026-01-10. Adjust the split."
        engine.dispose()
        storage.initialize(engine)
        state = client.get(url).raise_for_status().json()

    events = state["events"]
    visible = set()
    for e in events:
        visible.add(e.pop("key"))
        for key in ("amount", "received"):
            if key in e:
                e[key] = minor(e[key])
        for key in ("parts", "otherParts"):
            if key in e and e[key] is not None:
                for pair in e[key]:
                    assert type(pair[1]) is int
                    pair[1] = str(pair[1])
    with Session(engine) as db:
        _, meta = dashboard.settings(db)
        _, groups = dashboard.groups(db)
        owners = {}
        balances = []
        for i, account in enumerate(state["accounts"]):
            key = account["key"]
            [h] = groups[key]
            owners[h.id] = i
            data = account.get("buckets", {"items": [], "moves": []})
            amounts = buckets.replay(db, meta, h, data)
            balances.append(
                [account["currency"], minor(h.value), {str(k): str(v) for k, v in amounts.items()}]
            )
        legs = [
            [owners[p.ledger_item_id], str(p.date), minor(books.signed(p)), f"t{p.id}" in visible]
            for p in db.query(Transaction).order_by(Transaction.date, Transaction.id)
        ]
    engine.dispose()
    print("CASH", json.dumps(dict(events=events, legs=legs, balances=balances, shortfall=True)))


def expected():
    def event(i, day, kind, amount, note="", **extra):
        return dict(
            id=i,
            date=f"2026-01-{day:02d}",
            type=kind,
            amount=amount,
            note=note,
            source="",
            canClassify=kind == "Deposit",
            **extra,
        )

    return {
        "balances": [
            ["USD", "41300", {"0": "32700", "1": "8600"}],
            ["CAD", "6000", {"0": "2500", "1": "3500"}],
            ["USD", "4000", {"0": "4000"}],
        ],
        "legs": [
            [0, "2026-01-01", "50000", True],
            [1, "2026-01-01", "1000", True],
            [0, "2026-01-05", "700", True],
            [0, "2026-01-06", "-1700", True],
            [0, "2026-01-07", "-2500", True],
            [1, "2026-01-07", "5000", False],
            [0, "2026-01-08", "-4000", True],
            [2, "2026-01-08", "4000", False],
            [0, "2026-01-09", "-1200", True],
        ],
        "events": [
            event(0, 1, "Deposit", "50000"),
            event(1, 1, "Deposit", "1000"),
            event(
                0,
                7,
                "Transfer",
                "2500",
                "trip",
                other=1,
                received="5000",
                parts=[[1, "-2000"], [0, "-500"]],
                otherParts=[[1, "3500"], [0, "1500"]],
            ),
            event(0, 8, "Transfer", "4000", other=2, received="4000"),
            event(0, 5, "Deposit", "700", parts=[[0, "100"], [1, "600"]]),
            event(0, 9, "Withdraw", "1200"),
            event(0, 6, "Withdraw", "1700"),
        ],
        "shortfall": True,
    }


def projection(args, **opts):
    out = subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts)
    [row] = [line for line in out.stdout.splitlines() if line.startswith("CASH ")]
    return json.loads(row.removeprefix("CASH "))


def compare(case, test, want):
    with tempfile.TemporaryDirectory() as folder:
        legacy = projection(
            command("cash_reference.py", case), cwd=folder, env=isolated(Path(folder) / "home")
        )
    native = projection(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            f"foundation::accounts::tests::cash_cases::{test}",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(legacy, want)
    assert_json(native, want)
    assert_json(native, legacy)


if __name__ == "__main__":
    if sys.argv[1:] in (["child"], ["archived"], ["reverse"]):
        python_case(archived=sys.argv[1] == "archived", reverse=sys.argv[1] == "reverse")
    else:
        compare("child", "reference_cash", expected())
        print("Matched 3 balances, 9 signed legs, 7 visible events, splits and rejected shortfall.")
        compare(
            "archived",
            "archived_deposit_gift",
            {
                "closed": "2026-01-31",
                "balance": "500",
                "event": dict(
                    id=0,
                    date="2026-01-05",
                    type="Gift",
                    amount="500",
                    note="birthday",
                    source="",
                    canClassify=True,
                    parts=[[1, "300"], [0, "200"]],
                ),
            },
        )
        print("Matched archived Gift after reopen, including eligibility, note and split.")
        compare(
            "reverse",
            "reference_reversal",
            dict(
                before=[["47500", "39500", "8000"], ["6000", "2500", "3500"], [4, 3]],
                after=[["50000", "40000", "10000"], ["1000", "1000", "0"], [2, 2]],
                shortfall=True,
            ),
        )
        print("Matched archived transfer reversal, cash, splits, visibility and later shortfall.")
