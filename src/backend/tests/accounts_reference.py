"""Compare account commands on independent, reopened synthetic ledgers."""

import json
import subprocess
import sys
import tempfile
from contextlib import closing
from decimal import Decimal
from pathlib import Path

from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def python_case():
    prepare()
    from fastapi.testclient import TestClient

    from app import storage
    from app.database import engine
    from app.main import app

    storage.initialize(engine)
    url = "/api/dashboard"
    with closing(TestClient(app)) as client:

        def post(**payload):
            response = client.post(url, json=payload)
            response.raise_for_status()
            return response.json()["key"]

        bank = post(
            op="create",
            name="First",
            type="Savings",
            day="2026-01-01",
            amount="12.34",
            currency="CAD",
            apy=2.5,
            bank="  Crédit  Test ",
        )
        fund = post(
            op="create",
            name="Crypto IRA",
            type="Education",
            day="2026-01-01",
            bank="crédit test",
            amount="5.05",
            remind=90,
            stocks={"SYN": ["0.125", "20.01"]},
        )
        post(
            op="edit",
            key=bank,
            name="Second",
            apy=3.75,
            apyEffective="2026-01-05",
            bank="Crédit Test",
        )
        engine.dispose()
        storage.initialize(engine)
        state = client.get(url).raise_for_status().json()
        assert [a["key"] for a in state["accounts"]] == [fund, bank] == ["a2", "i1"]
        fields = "name type bank currency start checked remind include visible".split()
        accounts = [[a[k] for k in fields] for a in state["accounts"]]
        events = []
        for e in state["events"]:
            assert "other" not in e and "internal" not in e
            cash = Decimal(str(e["amount"])) * 100 if e["type"] == "Deposit" else None
            if cash is not None:
                assert int(cash) == cash
            events.append(
                [
                    e["id"],
                    e["date"],
                    e["type"].upper(),
                    str(int(cash)) if cash is not None else None,
                    str(e["units"]) if "units" in e else None,
                    str(e["price"]) if "price" in e else None,
                    e.get("symbol"),
                ]
            )
        rates = {d: str(r) for d, r in state["accounts"][1]["apyHistory"].items()}
        print("OPENINGS", json.dumps([accounts, events, rates]))
    engine.dispose()


def projection(args, **options):
    result = subprocess.run(
        args, check=True, capture_output=True, text=True, timeout=300, **options
    )
    [line] = [s for s in result.stdout.splitlines() if s.startswith("OPENINGS ")]
    return json.loads(line.removeprefix("OPENINGS "))


def compare():
    with tempfile.TemporaryDirectory() as folder:
        legacy = projection(
            command("accounts_reference.py", "child"),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )
    native = projection(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            "foundation::accounts::tests::reference_openings",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    start, today = "2026-01-01", "2026-01-31"
    expected = [
        [
            ["Crypto IRA", "Education", "Crédit Test", "USD", start, today, 90, True, True],
            ["Second", "Savings", "Crédit Test", "CAD", start, today, 30, True, True],
        ],
        [
            [1, start, "DEPOSIT", "1234", None, None, None],
            [0, start, "DEPOSIT", "505", None, None, None],
            [0, start, "BUY", None, "0.125", "20.01", "SYN"],
        ],
        {start: "2.5", "2026-01-05": "3.75"},
    ]
    assert_json(legacy, expected)
    assert_json(native, legacy)
    print("Matched two reopened accounts, three ordered opening events and APY history.")


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        python_case()
    else:
        compare()
