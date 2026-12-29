"""Run only via test_reference. One interpreter and one new ledger per case."""

import asyncio
import json
import re
import shutil
import sys
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient
from reference_env import FIXTURE, prepare
from reference_json import assert_json
from sqlalchemy.orm import Session

if __name__ != "__main__":
    raise RuntimeError("Use test_reference.py")

prepare()

import desktop  # noqa: E402
from app import storage  # noqa: E402
from app.database import engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services import books, income_schedules, snapshots  # noqa: E402

BASE = "/api/dashboard"
case = json.loads(FIXTURE.read_text())
income_schedules.uuid4 = lambda: UUID(hex=case["orbitId"])


def rows(sql):
    with engine.connect() as conn:
        return [list(r) for r in conn.exec_driver_sql(sql)]


def tracking():
    return rows(
        "SELECT record_id,entity,local_id,revision,deleted,acknowledged_revision "
        "FROM lumen_records ORDER BY record_id"
    )


def dump():
    with closing(engine.raw_connection()) as conn:
        return list(conn.driver_connection.iterdump())


def request(path=BASE, body=None, status=200, method=None):
    response = client.request(method or ("GET" if body is None else "POST"), path, json=body)
    assert response.status_code == status, (response.status_code, response.text)
    if status == 204:
        assert not response.content
        return None
    return response.json()


def post(**payload):
    return request(body=payload)["key"]


def restart():
    engine.dispose()
    storage.initialize(engine)


async def dispatch(path=BASE, **fields):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://local", trust_env=False
    ) as local:
        result = await desktop.dispatch(local, dict(path=path, **fields))
        assert set(result) == {"status", "body"} and type(result["status"]) is int
        assert isinstance(result["body"], str)
        return result["status"], result["body"]


def assert_fields(record, expected, path):
    """Compare selected fields while preserving the distinction between absent and null."""
    assert_json({k: record[k] for k in expected if k in record}, expected, path)


def transfer():
    assert rows("SELECT value FROM holdings ORDER BY id") == [
        [v] for v in case["transfer"]["balances"]
    ]
    assert (
        rows("SELECT id,ledger_item_id,trade_type,shares FROM transactions WHERE id>=3 ORDER BY id")
        == case["transfer"]["legs"]
    )
    pair = rows("SELECT link_id FROM transactions WHERE id>=3")
    assert len(pair) == 2 and pair[0] == pair[1] and pair[0][0]
    event = request()["events"][-1]
    assert_fields(
        event,
        dict(id=0, other=1, received=50, parts=[[0, -2500]], otherParts=[[0, 5000]]),
        "$.events[2]",
    )
    assert [r[3] for r in tracking() if r[1] == "transactions" and r[2] >= 3] == [2, 2]
    entity, key, ack = case["afterTransfer"]["acknowledge"]
    with engine.begin() as db:
        db.exec_driver_sql(
            "UPDATE lumen_records SET acknowledged_revision=? WHERE entity=? AND local_id=?",
            (ack, entity, key),
        )
    return {r[0] for r in tracking() if r[1] == "transactions" and r[2] >= 3}


def assert_result(data, retired):
    assert set(data) == set(case["dashboardKeys"]) and data["today"] == case["day"]
    assert_json([a["key"] for a in data["accounts"]], case["accounts"], "$.accounts")
    columns = ("key", "id", "type", "amount")
    assert len(data["events"]) == len(case["events"])
    for index, (event, values) in enumerate(zip(data["events"], case["events"], strict=True)):
        assert_fields(event, dict(zip(columns, values, strict=True)), f"$.events[{index}]")
    trade, split, pay = data["events"][-3:]
    assert_fields(trade, dict(other=1, units=0.5, price=20.01), "$.events[2]")
    assert "other" not in split
    assert_fields(split, dict(parts=[[0, 100], [1, 600]]), "$.events[3]")
    assert (
        rows("SELECT id,ledger_item_id,trade_type,shares FROM transactions ORDER BY date,id")
        == case["orderedRows"]
    )
    assert rows("SELECT value FROM holdings WHERE id<=3 ORDER BY id") == [[v] for v in case["cash"]]
    with Session(engine) as db:
        book = books.replay(books.history_for(db, [4])[4])
        assert book.basis == Decimal(case["basis"]) and book.units == Decimal("0.5")
    assert rows(
        "SELECT count(*),count(DISTINCT link_id) FROM transactions "
        "WHERE id IN (3,4) AND link_id IS NOT NULL"
    ) == [[2, 1]]
    [task] = data["tasks"]
    [orbit] = data["orbits"]
    [goal] = data["goals"]
    assert_fields(task, dict(account="i1", repeat="Monthly", revision=1), "$.tasks[0]")
    assert_fields(orbit, dict(account="i1", date="2026-02-28", id=case["orbitId"]), "$.orbits[0]")
    assert_fields(pay, dict(orbitId=case["orbitId"]), "$.events[4]")
    plan = next(s[1] for s in case["steps"] if s[0] == "/planner")
    assert_json(data["planner"], {**plan, "revision": 1}, "$.planner")
    assert data["planner"]["months"]["2026-01"]["income"][0]["orbit"] == pay["orbitId"]
    [node] = data["constellations"]["graph"]["nodes"]
    assert_fields(node, dict(goalId=1), "$.constellations.graph.nodes[0]")
    assert_fields(goal, dict(id=1, name="Journey", links=["i1:1"], due=None), "$.goals[0]")
    assert data["accounts"][1]["buckets"]["items"][0]["name"] == "Trip"
    records = tracking()
    assert {r[0] for r in records if r[4]} == retired
    assert sorted(r[1:] for r in records if r[4]) == case["afterTransfer"]["tombstones"]
    assert rows("SELECT id FROM users") == [[case["owner"]]]
    assert all(re.fullmatch("[0-9a-f]{32}", r[0]) for r in records)
    assert all(r[3:] == [1, 0, 0] for r in records if r[1] == "transactions" and not r[4])
    assert rows("PRAGMA foreign_key_check") == []
    assert rows("SELECT account_id FROM holdings ORDER BY id") == [[1], [2], [3], [3]]
    assert rows("SELECT asset_id FROM scheduled_tasks ORDER BY id") == [[1], [1]]
    assert rows("SELECT net_worth FROM net_worth_history ORDER BY date") == [
        [round(v * 100)] for v in case["totals"].values()
    ]
    totals = {k: v[0] for k, v in data["historyCache"]["totals"].items()}
    assert_json(totals, case["totals"], "$.historyCache.totals")


def rebuild():
    with Session(engine) as db:
        return snapshots.refresh(db, force=True)


def repair():
    symbol, day, price = case["quote"]
    with engine.begin() as db:
        db.exec_driver_sql(
            "INSERT INTO equity_history(ticker,date,trading_date,interval,"
            "close_price) VALUES(?,?,?,'1d',?)",
            (symbol, day, day, price),
        )
    assert rebuild()


def capture(name):
    """Save a quiescent checkpoint only for the Rust comparison child."""
    assert engine.pool.checkedout() == 0
    engine.dispose()
    source = Path("lumen.db")
    assert not list(source.parent.glob("lumen.db-*"))
    assert source.read_bytes()[18:20] == b"\x01\x01"
    folder = Path(name)
    folder.mkdir()
    shutil.copyfile(source, folder / source.name)


def checked_reopen(*, invalid_category=False):
    """Run real startup without altering the fixture."""
    engine.dispose()
    path = Path("lumen.db")
    before = path.read_bytes()
    entries = set(path.parent.iterdir())
    if invalid_category:
        from app.migrations.validation import validate

        with closing(engine.raw_connection()) as conn:
            with pytest.raises(ValueError, match="is not a valid LedgerItemType"):
                validate(conn.driver_connection)
        with pytest.raises(storage.StartupError):
            restart()
    else:
        restart()
    assert path.read_bytes() == before and set(path.parent.iterdir()) == entries


def seed_holding(category, *, portfolio=False):
    from app.models.ledger import LedgerItem

    with Session(engine) as db:
        db.connection().exec_driver_sql("INSERT INTO users(id) VALUES(1)")
        db.connection().exec_driver_sql(
            "INSERT INTO accounts(id,user_id,name,portfolio) VALUES(1,1,'Synthetic',?)",
            (portfolio,),
        )
        db.add(
            LedgerItem(
                id=1,
                account_id=1,
                user_id=1,
                category=category,
                attributes={"ticker": "TEST"} if portfolio else {},
            )
        )
        db.commit()
    assert not rows("SELECT id FROM transactions")


def signed_zero():
    from app.models.ledger import LedgerItemType

    seed_holding(LedgerItemType.EQUITY, portfolio=True)
    prices = []
    for raw in ("-0.00", "-0", "-0.000000000000"):
        request(
            "/api/transactions/",
            dict(ledger_item_id=1, trade_type="BUY", shares="0.5", price=raw, date="2026-01-01"),
            201,
        )
        prices.append(str(Decimal(raw)))
        assert rows("SELECT price FROM transactions ORDER BY id") == [[p] for p in prices]
        checked_reopen()
        if len(prices) == 1:
            capture("single")
    capture("zeros")
    print(json.dumps(prices))


def categories():
    from app.models.ledger import LedgerItem, LedgerItemType

    seed_holding(LedgerItemType.VEHICLE)
    checked_reopen()
    capture("vehicle")
    for bad, folder in (("BOGUS", "unknown"), ("", "empty")):
        with engine.begin() as db:
            db.exec_driver_sql("UPDATE holdings SET category=? WHERE id=1", (bad,))
        checked_reopen(invalid_category=True)
        capture(folder)

    # SQLAlchemy Enum stores member names. Exercise the binding and startup parser.
    names = [kind.name for kind in LedgerItemType]
    assert names == [kind.value for kind in LedgerItemType]
    assert names == LedgerItem.__table__.c.category.type.enums
    debts = {"MORTGAGE", "CREDIT_CARD", "AUTO_LOAN", "STUDENT_LOAN", "CUSTOM_LIABILITY"}
    with Session(engine) as db:
        db.connection().exec_driver_sql("UPDATE holdings SET category='VEHICLE' WHERE id=1")
        for key, kind in enumerate(LedgerItemType, 2):
            db.connection().exec_driver_sql(
                "INSERT INTO accounts(id,user_id,name,portfolio) VALUES(?,1,'Synthetic',0)",
                (key,),
            )
            db.add(
                LedgerItem(
                    id=key,
                    account_id=key,
                    user_id=1,
                    category=kind,
                    is_liability=int(kind.name in debts),
                )
            )
        db.commit()
    assert rows("SELECT category FROM holdings WHERE id>1 ORDER BY id") == [[n] for n in names]
    checked_reopen()
    capture("categories")
    print(json.dumps(names))


async def supported(*, checkpoints=False):
    initial = request()
    assert await dispatch(BASE + "?since_quotes=" + initial["quoteVersion"]) == (204, "")
    assert await dispatch("/api/ledger/") == (404, "")
    assert (await dispatch(BASE + "/planner", payload=None))[0] == 405
    assert (await dispatch(payload={}))[0] == 422
    for value in (None, "", "null"):
        status, raw = await dispatch(payload=dict(op="confirm", key=value))
        assert status == (422 if value is None else 409)
        error = json.loads(raw)["detail"]
        if value is None:
            assert_json(error[0]["loc"], ["body", "key"], "$.detail[0].loc")
        else:
            assert error == "Account unavailable. Refresh the dashboard."
    assert_json(request(), initial)
    assert not tracking()
    for step, (suffix, body, status, expected) in enumerate(case["steps"], 1):
        before = dump() if status >= 400 else None
        code, raw = await dispatch(BASE + suffix, payload=body)
        assert code == status, (body, code, raw)
        assert_json(json.loads(raw), expected, f"step {step} {BASE}{suffix} $")
        if before is not None:
            assert before == dump()
        if body.get("type") == "Transfer" and code == 200:
            retired = transfer()
            if checkpoints:
                capture("transfer")
        if body.get("op") == "delete":
            assert rows("SELECT value FROM holdings ORDER BY id") == [[500], [10]]
            assert rows("SELECT id FROM transactions ORDER BY id") == [[1], [2]]
            if checkpoints:
                capture("reversed")
    assert rebuild() is False
    cache = request()["historyCache"]
    assert_fields(cache, dict(missing=case["quote"][1], totals={}), "$.historyCache")
    day = case["quote"][1]
    repair()
    baseline = request()
    assert_result(baseline, retired)
    links = rows("SELECT id,link_id FROM transactions ORDER BY id")
    records = tracking()
    restart()
    assert_json(request(), baseline)
    assert tracking() == records
    assert rows("SELECT id,link_id FROM transactions ORDER BY id") == links
    post(op="process_orbits")
    assert_result(request(), retired)
    records = tracking()
    prefs = case["preferences"]
    storage_path = BASE + "/storage"
    for complete in (True, False):
        payload = request(storage_path, dict(action="export", complete=complete, preferences=prefs))
        deleted = request(storage_path, dict(action="delete", confirm="DELETE"))
        assert_json(deleted, {"deleted": True})
        assert not tracking()
        assert_json(request()["accounts"], [], "$.accounts")
        info = request(storage_path, dict(action="restore", confirm="RESTORE", **payload))
        assert_fields(info, {"preferences": prefs}, "$")
        restart()
        assert tracking() == records
        assert rows("SELECT id,link_id FROM transactions ORDER BY id") == links
        if not complete:
            assert_json(request()["historyCache"]["totals"], {}, "$.historyCache.totals")
            assert not rows("SELECT id FROM equity_history")
            repair()
        assert_result(request(), retired)
    if checkpoints:
        capture("final")
    # Mutate a valid number without changing the expected file.
    baseline["historyCache"]["totals"][day][0] += 0.01
    expected_total = case["totals"][day]
    mismatch = f'$.historyCache.totals["{day}"]: expected number {expected_total}, actual number '
    with pytest.raises(AssertionError, match=re.escape(mismatch)):
        assert_result(baseline, retired)
    baseline["historyCache"]["totals"][day][0] = expected_total
    assert_result(baseline, retired)
    paths = app.openapi()["paths"]
    assert sum(map(len, paths.values())) == 43
    dashboard = {
        (method, path)
        for path, methods in paths.items()
        if path.startswith(BASE)
        for method in methods
    }
    assert dashboard == {("get", BASE)} | {
        ("post", BASE + suffix)
        for suffix in ("", "/rates", "/planner", "/storage", "/goals", "/constellations")
    }
    schemas = app.openapi()["components"]["schemas"]
    legacy = {"task", "goal", "complete"}
    active = set(
        "bucket create edit confirm transaction classify rename_source link_payment "
        "delete delete_account archive_account link_orbit end_orbit reactivate_orbit "
        "save_orbit pause_orbit skip_orbit delete_orbit record_orbit process_orbits "
        "save_task delete_task".split()
    )
    assert set(schemas["Command"]["properties"]["op"]["enum"]) == active | legacy
    assert set(schemas["Operation"]["properties"]["action"]["enum"]) == set(
        "transfer status usage export preview restore delete optimize verify rebuild".split()
    )
    print(
        json.dumps(
            dict(
                snapshot=baseline,
                records=sorted(r[1:] for r in records),
                identities=[r[0] for r in records],
            ),
            sort_keys=True,
        )
    )


async def corrupt_rate(flag):
    """Change only the selected real reply, leaving the request and fixture untouched."""
    from unittest.mock import patch

    original = desktop.dispatch

    async def changed(local, message):
        result = await original(local, message)
        if message["path"] == BASE + "/rates" and message["payload"].get(flag):
            body = json.loads(result["body"])
            assert body["ok"] is True
            result["body"] = json.dumps({**body, "ok": 1})
        return result

    with patch.object(desktop, "dispatch", changed):
        await supported()


def defect(reason):
    print(reason)
    raise SystemExit(42)


def bank():
    assert post(op="create", type="Checking", name="Bank", amount=500) == "i1"


def cash():
    return rows("SELECT value FROM holdings WHERE id=1")[0][0]


def deposit(amount):
    post(op="transaction", type="Deposit", key="i1", amount=amount)


def stale_delete():
    bank()
    deposit(5)
    delete = dict(op="delete", key="t2")
    request(body=delete)
    deposit(11)
    restart()
    assert cash() == 511
    result = client.post(BASE, json=delete)
    if cash() == 500:
        assert result.status_code == 200
        assert len([r for r in tracking() if r[1:3] == ["transactions", 2] and r[4]]) == 2
        defect("Replayed t2 delete erased the replacement deposit")
    assert cash() == 511 and result.status_code in (404, 409, 422)


def mixed(payment):
    bank()
    if payment:
        card = post(op="create", type="Credit card", name="Card", amount=60)
        post(op="transaction", type="Payment", other="i1", key=card, amount=10)
        key = next(e["key"] for e in request()["events"] if e["type"] == "Payment")
    else:
        post(op="transaction", type="Gift", key="i1", amount=10, source="Friend", note="Old")
    deleted = client.delete("/api/transactions/2")
    if deleted.status_code == 409:
        assert cash() == (490 if payment else 510)
        return
    assert deleted.status_code == 204
    tx = request(
        "/api/transactions/",
        dict(ledger_item_id=1, trade_type="DEPOSIT", shares=77, price=1, date=case["day"]),
        201,
    )
    assert cash() == 577
    events = request()["events"]
    if payment:
        visible = any(e["amount"] == 77 for e in events)
        reversal = client.post(BASE, json=dict(op="delete", key=key))
        if cash() == 500:
            assert tx["id"] == 2 and not visible and reversal.status_code == 200
            defect("Payment reversal deleted an unrelated 77 deposit")
        assert cash() == 577 and visible and reversal.status_code in (200, 404, 409)
    else:
        [event] = [e for e in events if e["amount"] == 77]
        fields = event["type"], event["source"], event["note"]
        if fields == ("Gift", "Friend", "Old"):
            assert tx["id"] == 2
            defect("Public replacement inherited the deleted Gift annotation")
        assert fields == ("Deposit", "", "")


def orphan():
    bank()
    attrs = dict(
        type="EQUITY", ticker="TEST", purchase_price=100, holdings=2, date_purchased=case["day"]
    )
    item = request(
        "/api/ledger/",
        dict(name="Only", value=200, is_liability=False, attributes=attrs, funding_id=1),
        201,
    )
    assert item["id"] == 2 and cash() == 300
    result = client.post(BASE, json=dict(op="delete", key="t2"))
    if result.status_code == 409:
        assert cash() == 300
    else:
        assert result.status_code == 200 and cash() == 500
        empty = rows(
            "SELECT id FROM accounts WHERE NOT portfolio AND NOT EXISTS "
            "(SELECT 1 FROM holdings WHERE account_id=accounts.id)"
        )
        if empty == [[2]]:
            assert client.get(BASE).status_code == 500
            defect("Reversing the only standalone trade left an empty parent and HTTP 500")
        assert not empty
    restart()
    request()


def goal(name, link="i1"):
    return request(BASE + "/goals", dict(action="save", name=name, links=[link], amount=1000))


def goal_reuse(graph):
    bank()
    old = goal("Original")
    if graph:
        request(
            BASE + "/constellations", next(s[1] for s in case["steps"] if s[0] == "/constellations")
        )
        deleted = client.delete("/api/goals/1")
        if deleted.status_code == 409:
            assert request()["goals"][0]["name"] == "Original"
            return
        assert deleted.status_code == 204
    else:
        request("/api/alerts/evaluate", {})
        assert len(request("/api/alerts/")) == 1
        request(BASE + "/goals", dict(action="delete", id=old["id"], revision=old["revision"]))
    new = goal("Replacement")
    if graph:
        node = request()["constellations"]["graph"]["nodes"][0]
        if node["goalId"] == new["id"]:
            assert_json(node["goalId"], new["id"], "$.constellations.graph.nodes[0].goalId")
            assert_json(new["id"], old["id"], "$.id")
            defect("Public deletion redirected the saved milestone to a new goal")
        assert node["goalId"] is None
    else:
        assert request("/api/goals/")[0]["progress_percentage"] == 50
        request("/api/alerts/evaluate", {})
        messages = [a["message"] for a in request("/api/alerts/")]
        if len(messages) == 1 and "Original" in messages[0]:
            assert_json(new["id"], old["id"], "$.id")
            defect("Original 50% alert suppressed a new goal's milestone")
        assert sum("Replacement" in m for m in messages) == 1


def split():
    group = post(op="create", type="Brokerage", name="Group", amount=40)
    goal("Group goal", group)
    result = client.delete("/api/accounts/1")
    data = request()
    keys = {a["key"] for a in data["accounts"]}
    links = data["goals"][0]["links"]
    if result.status_code == 204 and group not in keys and links == [group]:
        defect("Public portfolio split stranded a goal on the old group")
    assert result.status_code == 409 and group in keys and links == [group]


def reparent():
    attrs = dict(
        type="EQUITY", ticker="TEST", purchase_price=100, holdings=2, date_purchased=case["day"]
    )
    request(
        "/api/ledger/", dict(name="Position", value=200, is_liability=False, attributes=attrs), 201
    )
    goal("Position")
    group = post(op="create", type="Brokerage", name="Group")
    response = client.put("/api/ledger/1", json=dict(attributes=dict(attrs, account_id=2)))
    data = request()
    keys = [a["key"] for a in data["accounts"]]
    links = data["goals"][0]["links"]
    if response.status_code == 200 and keys == [group] and links == ["i1"]:
        defect("Reparented holding left a goal linked to a missing single")
    assert response.status_code == 409 and "i1" in keys and links == ["i1"]


def duplicate():
    bank()
    deposit(11)  # simulate losing the successful response
    restart()
    retry = client.post(BASE, json=dict(op="transaction", type="Deposit", key="i1", amount=11))
    if cash() == 522:
        assert retry.status_code == 200
        defect("Lost-reply retry posted twice. A versioned intent key is needed")
    assert cash() == 511 and retry.status_code in (200, 409, 422)


def stale_settings():
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from app.services import dashboard_commands

    bank()
    loaded, release = Event(), Event()
    original = dashboard_commands.settings

    def paused(db):
        value = original(db)
        # A future writer holding a reservation can run to completion first.
        if not db.connection().connection.driver_connection.in_transaction:
            loaded.set()
            assert release.wait(10)
        return value

    dashboard_commands.settings = paused
    plan = dict(
        revision=0,
        months={"2026-01": dict(currency="USD", track=True, rows=[], income=[])},
        templates=[],
    )
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(
            client.post, BASE, json=dict(op="transaction", key="i1", type="Deposit", amount=1)
        )
        pending.add_done_callback(lambda _: loaded.set())
        try:
            assert loaded.wait(10)
            request(BASE + "/planner", plan)
            assert_json(request()["planner"]["revision"], 1, "$.planner.revision")
        finally:
            release.set()
        response = pending.result()
    restart()
    if response.status_code == 200:
        assert cash() == 501
    current = request()["planner"]
    if current["revision"] == 0:
        assert_json(current, dict(revision=0, months={}, templates=[]), "$.planner")
        assert response.status_code == 200
        defect("Concurrent deposit overwrote a committed planner month")
    assert_json(current, {**plan, "revision": 1}, "$.planner")
    assert response.status_code in (200, 409)


probes = {
    "signed_zero": signed_zero,
    "categories": categories,
    "core": lambda: asyncio.run(supported(checkpoints=True)),
    "supported": lambda: asyncio.run(supported()),
    "bad_import": lambda: asyncio.run(corrupt_rate("import_only")),
    "bad_cache": lambda: asyncio.run(corrupt_rate("cached_only")),
    "delete": stale_delete,
    "annotation": lambda: mixed(False),
    "payment": lambda: mixed(True),
    "orphan": orphan,
    "graph": lambda: goal_reuse(True),
    "milestone": lambda: goal_reuse(False),
    "split": split,
    "reparent": reparent,
    "retry": duplicate,
    "settings": stale_settings,
}

storage.initialize(engine)
try:
    with closing(TestClient(app, raise_server_exceptions=False)) as client:
        probes[sys.argv[1]]()
finally:
    engine.dispose()
