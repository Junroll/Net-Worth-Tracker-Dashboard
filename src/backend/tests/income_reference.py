"""Compare income postings, skips and schedule transitions offline."""

import json
import sys
import tempfile
from contextlib import closing
from datetime import date
from pathlib import Path

from cash_reference import minor, projection
from reference_env import BACKEND, command, isolated, prepare
from reference_json import assert_json


def legacy(case):
    variable = case == "variable"
    lifecycle = case == "lifecycle"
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
        if lifecycle:
            # Create before the first due day to avoid automatic posting on save.
            income_schedules.today = lambda: date(2026, 1, 30)
        post(
            "save_orbit",
            schedule=dict(
                account=key,
                date=due,
                source="Job",
                type="Paycheck",
                amount=25,
                auto=lifecycle or case == "save",
                variable=variable,
                repeat="Monthly",
            ),
        )
        [schedule] = client.get(url).raise_for_status().json()["orbits"]
        token = schedule["id"]
        if case in ("save", "overdue"):

            def saved():
                engine.dispose()
                storage.initialize(engine)
                [row] = client.get(url).raise_for_status().json()["orbits"]
                assert row["id"] == token
                with Session(engine) as db:
                    [holding] = dashboard.groups(db)[1][key]
                    return [
                        row["source"], row["date"], row["last"], row["anchor"], minor(holding.value)
                    ]

            monthly = case == "save"
            first = saved() if monthly else None

            class SaveClock(books.datetime):
                @classmethod
                def now(cls, tz=None):
                    return super().now(tz).replace(
                        month=2 if monthly else 4, day=28 if monthly else 5
                    )

            books.datetime = SaveClock
            expected = "2026-02-28" if monthly else due
            post(
                "save_orbit",
                scheduleId=token,
                expected=expected,
                schedule=dict(
                    account=key,
                    date=expected,
                    source="New   Job" if monthly else "Job",
                    type="Paycheck",
                    amount=25,
                    auto=True,
                    repeat="Monthly",
                ),
            )
            print("CASH", json.dumps([first, saved()] if monthly else saved()))
            engine.dispose()
            return
        if lifecycle:
            states = []

            def snapshot():
                engine.dispose()
                storage.initialize(engine)
                [row] = client.get(url).raise_for_status().json()["orbits"]
                assert row["id"] == token and row["amount"] == 25
                with Session(engine) as db:
                    [holding] = dashboard.groups(db)[1][key]
                    states.append(
                        [
                            row["date"],
                            row.get("last"),
                            row["paused"],
                            row["auto"],
                            row.get("endedOn"),
                            minor(holding.value),
                        ]
                    )

            post("pause_orbit", scheduleId=token, expected=due, paused=True)
            snapshot()

            class March(books.datetime):
                @classmethod
                def now(cls, tz=None):
                    return super().now(tz).replace(month=3, day=31)

            books.datetime = March
            income_schedules.today = books.today
            post("pause_orbit", scheduleId=token, expected=due, paused=False)
            snapshot()
            post("end_orbit", scheduleId=token, expected="2026-04-30", day="2026-01-01")
            snapshot()
            engine.dispose()
            print("CASH", json.dumps(states))
            return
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
    if sys.argv[1:] in (["child"], ["variable"], ["lifecycle"], ["save"], ["overdue"]):
        legacy(sys.argv[1])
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
        compare(
            "lifecycle",
            "lifecycle::resume_monthly",
            [
                ["2026-01-31", None, True, True, None, "10000"],
                ["2026-04-30", "2026-03-31", False, True, None, "12500"],
                ["2026-04-30", "2026-03-31", False, False, "2026-01-01", "12500"],
            ],
        )
        compare(
            "save",
            "save::save_monthly",
            [
                ["Job", "2026-02-28", "2026-01-31", 31, "12500"],
                ["New Job", "2026-03-31", "2026-02-28", 31, "15000"],
            ],
        )
        compare(
            "overdue",
            "save::overdue",
            ["Job", "2026-04-30", "2026-03-31", 31, "17500"],
        )
        print("Matched reopened income, skip, lifecycle, monthly save and overdue edit.")
