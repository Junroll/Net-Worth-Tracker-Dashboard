"""Compare reopened manual events and their hidden cash legs, using synthetic files."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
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
    from app.models.transaction import Transaction
    from app.services import books, dashboard

    storage.initialize(engine)
    url = "/api/dashboard"
    with closing(TestClient(app)) as client:

        def post(op, **data):
            return client.post(url, json=dict(op=op, **data)).raise_for_status().json()["key"]

        def events():
            return client.get(url).raise_for_status().json()["events"]

        def snapshot():
            engine.dispose()
            storage.initialize(engine)
            visible = events()
            manual = [e for e in visible if e["id"] == 0]
            keys = [e["key"] for e in manual]
            with Session(engine) as db:
                _, groups = dashboard.groups(db)
                [debt], [cash] = groups[card], groups[bank]
                legs = db.query(Transaction).order_by(Transaction.date, Transaction.id).all()
                ids = [p.id for p in legs]
                assert all(p.ledger_item_id == cash.id for p in legs)
                rows = []
                left = int(minor(manual[0]["amount"]))
                for e in manual:
                    link = keys.index(e["statement"]) if "statement" in e else None
                    leg = ids.index(e["cashTx"]) if "cashTx" in e else None
                    if link == 0:
                        left -= int(minor(e["amount"]))
                    if leg is not None:
                        assert e["other"] == 1 and e["funding"] == cash.id
                    rows.append([e["date"], e["type"], minor(e["amount"]), e["note"], link, leg])
                shown = {e["key"] for e in visible}
                posts = [[minor(books.signed(p)), f"t{p.id}" in shown] for p in legs]
                return [minor(debt.value), str(left), minor(cash.value), rows, posts]

        card = post("create", type="Credit card", name="Card", day="2026-01-01")
        bank = post("create", type="Checking", name="Bank", day="2026-01-01", amount=500)
        tx = dict(key=card, day="2026-01-05")
        post("transaction", type="Statement", amount=120, **tx)
        bill = events()[0]["key"]
        post("transaction", type="Charge", amount=30, **tx)
        pay = dict(**tx, type="Payment", statement=bill, other=bank)
        post("transaction", amount=45, note="first", **pay)
        refused = []
        for payload, detail, tag in [
            (
                dict(op="transaction", amount=80, **pay),
                "Check the statement date and remaining amount.",
                "remainder",
            ),
            (
                dict(op="delete", key=bill),
                "Unlink its payments before deleting this statement.",
                "dependent",
            ),
        ]:
            response = client.post(url, json=payload)
            assert response.status_code == 409 and response.json()["detail"] == detail
            refused.append(tag)
        post("transaction", key=card, day="2026-01-06", type="Payment", amount=25, other=bank)
        before = snapshot()
        second = events()[3]["key"]
        post("link_payment", key=card, payment=second, statement=bill)
        linked = snapshot()
        post("link_payment", key=card, payment=second)
        assert_json(snapshot(), before)
        post("delete", key=second)
        after = snapshot()
        engine.dispose()
        print("MANUAL", json.dumps([before, linked, after, refused]))


def project(args, **opts):
    out = subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=300, **opts)
    [row] = [line for line in out.stdout.splitlines() if line.startswith("MANUAL ")]
    return json.loads(row.removeprefix("MANUAL "))


def compare():
    with tempfile.TemporaryDirectory() as folder:
        legacy = project(
            command("manual_reference.py", "child"), cwd=folder, env=isolated(Path(folder) / "home")
        )
    native = project(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            "foundation::accounts::tests::manual_cases::reference_manual",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    first = [
        ["2026-01-05", "Statement", "12000", "", None, None],
        ["2026-01-05", "Charge", "3000", "", None, None],
        ["2026-01-05", "Payment", "4500", "first", 0, 1],
    ]
    last = ["2026-01-06", "Payment", "2500", ""]
    legs = [["50000", True], ["-4500", False], ["-2500", False]]
    expected = [
        ["8000", "7500", "43000", [*first, [*last, None, 2]], legs],
        ["8000", "5000", "43000", [*first, [*last, 0, 2]], legs],
        ["10500", "7500", "45500", first, legs[:2]],
        ["remainder", "dependent"],
    ]
    assert_json(legacy, expected)
    assert_json(native, expected)
    assert_json(native, legacy)
    print(
        "Matched three reopened states, event links, remaining debt, cash visibility and refusals."
    )


if __name__ == "__main__":
    python_case() if sys.argv[1:] == ["child"] else compare()
