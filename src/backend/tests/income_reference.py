"""Compare one manual fixed deposit and the following anchored dates offline."""

import json
import sys
import tempfile
from contextlib import closing
from datetime import date
from pathlib import Path

from cash_reference import minor, projection
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def legacy():
    prepare()
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app import storage
    from app.database import engine
    from app.main import app
    from app.services import dashboard, income_schedules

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
                repeat="Monthly",
            ),
        )
        [schedule] = client.get(url).raise_for_status().json()["orbits"]
        token = schedule["id"]
        income_schedules.today = lambda: date(2026, 4, 5)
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


if __name__ == "__main__":
    if sys.argv[1:] == ["child"]:
        legacy()
    else:
        with tempfile.TemporaryDirectory() as folder:
            python = projection(
                command("income_reference.py", "child"),
                cwd=folder,
                env=isolated(Path(folder) / "home"),
            )
        rust = projection(
            [
                "cargo",
                "test",
                "--locked",
                "--lib",
                "foundation::accounts::tests::income_cases::reference_income",
                "--",
                "--exact",
                "--nocapture",
            ],
            cwd=BACKEND.parent / "lumen-core",
        )
        assert_json(
            python, ["2026-01-31", "2500", "Job", "Paycheck", "12500", "2026-02-28", "2026-03-31"]
        )
        assert_json(rust, python)
        print("Matched reopened income, balance, source, type and anchored dates.")
