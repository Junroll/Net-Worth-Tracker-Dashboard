"""Compare manual fixed and variable income and one skipped date offline."""

import json
import sys
import tempfile
from contextlib import closing
from datetime import date
from pathlib import Path

from cash_reference import minor, projection
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def legacy(variable):
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.main import app
    from app.services import books, dashboard, income_schedules

    storage.initialize(engine)
    url = "/api/dashboard"
    with closing(TestClient(app)) as client:

        def post(op, **fields):
            return client.post(url, json=dict(op=op, **fields)).raise_for_status().json()["key"]

        key = post("create", type="Checking", day="2026-01-01", name="Bank", amount=100)
        due = "2026-01-31"
        post(
            "save_orbit",
            schedule=dict(
                account=key,
                date=due,
                source="Job",
                type="Paycheck",
                amount=25,
                auto=False,
                variable=variable,
                repeat="Monthly",
            ),
        )
        [schedule] = client.get(url).raise_for_status().json()["orbits"]
        token = schedule["id"]
        income_schedules.today = lambda: date(2026, 4, 5)
        if variable:

            class April(books.datetime):
                @classmethod
                def now(cls, tz=None):
                    return super().now(tz).replace(month=4, day=5)

            books.datetime = April
            states = []
            for expected, actual in [(due, "37.42"), ("2026-02-28", None), ("2026-03-31", "12.58")]:
                if actual is None:
                    post("skip_orbit", scheduleId=token, expected=expected)
                else:
                    post("record_orbit", scheduleId=token, expected=expected, actual=actual)
                engine.dispose()
                storage.initialize(engine)
                data = client.get(url).raise_for_status().json()
                [schedule] = data["orbits"]
                assert schedule["id"] == token
                with Session(engine) as db:
                    [holding] = dashboard.groups(db)[1][key]
                    states.append(
                        [
                            minor(holding.value),
                            minor(schedule["amount"]),
                            schedule["date"],
                            schedule["last"],
                        ]
                    )
            assert sorted(
                (event["date"], minor(event["amount"]))
                for event in data["events"]
                if event.get("orbitId") == token
            ) == [(due, "3742"), ("2026-03-31", "1258")]
            print("CASH", json.dumps(states))
            engine.dispose()
            return
        post("record_orbit", scheduleId=token, expected=due)
        engine.dispose()
        storage.initialize(engine)
        data = client.get(url).raise_for_status().json()
        [event] = [e for e in data["events"] if e.get("orbitId") == token]
        [schedule] = data["orbits"]
        assert event["orbitId"] == schedule["id"] == token and schedule["last"] == due
        with Session(engine) as db:
            [holding] = dashboard.groups(db)[1][key]
            [row] = income_schedules.schedules(db)
            income_schedules.advance(row)
            print(
                "CASH",
                json.dumps(
                    [
                        event["date"],
                        minor(event["amount"]),
                        event["source"],
                        event["type"],
                        minor(holding.value),
                        schedule["date"],
                        row.next_due.date().isoformat(),
                    ]
                ),
            )
    engine.dispose()


def compare(case, test, expected):
    with tempfile.TemporaryDirectory() as folder:
        python = projection(
            command("income_reference.py", case),
            cwd=folder,
            env=isolated(Path(folder) / "home"),
        )
    rust = projection(
        [
            "cargo",
            "test",
            "--locked",
            "--lib",
            f"foundation::accounts::tests::income_cases::{test}",
            "--",
            "--exact",
            "--nocapture",
        ],
        cwd=BACKEND.parent / "lumen-core",
    )
    assert_json(python, expected)
    assert_json(rust, python)


if __name__ == "__main__":
    if sys.argv[1:] in (["child"], ["variable"]):
        legacy(sys.argv[1] == "variable")
    else:
        compare(
            "child",
            "reference_income",
            ["2026-01-31", "2500", "Job", "Paycheck", "12500", "2026-02-28", "2026-03-31"],
        )
        compare(
            "variable",
            "installments::variable_sequence",
            [
                ["13742", "2500", "2026-02-28", "2026-01-31"],
                ["13742", "2500", "2026-03-31", "2026-01-31"],
                ["15000", "2500", "2026-04-30", "2026-03-31"],
            ],
        )
        print("Matched reopened fixed and variable deposits, skip, estimates and anchored dates.")
