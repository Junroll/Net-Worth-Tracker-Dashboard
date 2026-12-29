"""Run only via test_reference. One interpreter and one new ledger per case."""

import asyncio
import json
import re
import sys
from contextlib import closing
from decimal import Decimal
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient
from reference_env import FIXTURE, prepare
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
    assert (event["id"], event["other"], event["received"]) == (0, 1, 50)
    assert event["parts"] == [[0, -2500]] and event["otherParts"] == [[0, 5000]]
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
    assert [a["key"] for a in data["accounts"]] == case["accounts"]
    assert [[e[k] for k in ("key", "id", "type", "amount")] for e in data["events"]] == case[
        "events"
    ]
    trade, split, pay = data["events"][-3:]
    assert (trade["other"], trade["units"], trade["price"]) == (1, 0.5, 20.01)
    assert "other" not in split and split["parts"] == [[0, 100], [1, 600]]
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
    assert task["account"] == orbit["account"] == "i1"
    assert task["repeat"] == "Monthly" and task["revision"] == 1
    assert orbit["date"] == "2026-02-28" and orbit["id"] == pay["orbitId"]
    assert data["planner"] == {
        **next(s[1] for s in case["steps"] if s[0] == "/planner"),
        "revision": 1,
    }
    assert data["planner"]["months"]["2026-01"]["income"][0]["orbit"] == pay["orbitId"]
    [node] = data["constellations"]["graph"]["nodes"]
    assert node["goalId"] == goal["id"] == 1 and goal["name"] == "Journey"
    assert goal["links"] == ["i1:1"] and goal["due"] is None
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
    assert totals == case["totals"], totals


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


async def supported():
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
            assert error[0]["loc"] == ["body", "key"]
        else:
            assert error == "Account unavailable. Refresh the dashboard."
    assert request() == initial
    assert not tracking()
    for suffix, body, status, expected in case["steps"]:
        before = dump() if status >= 400 else None
        code, raw = await dispatch(BASE + suffix, payload=body)
        assert (code, json.loads(raw)) == (status, expected), (body, code, raw)
        if before is not None:
            assert before == dump()
        if body.get("type") == "Transfer" and code == 200:
            retired = transfer()
        if body.get("op") == "delete":
            assert rows("SELECT value FROM holdings ORDER BY id") == [[500], [10]]
            assert rows("SELECT id FROM transactions ORDER BY id") == [[1], [2]]
    assert rebuild() is False
    cache = request()["historyCache"]
    assert cache["missing"] == case["quote"][1] and cache["totals"] == {}
    day = case["quote"][1]
    repair()
    baseline = request()
    assert_result(baseline, retired)
    links = rows("SELECT id,link_id FROM transactions ORDER BY id")
    records = tracking()
    restart()
    assert request() == baseline and tracking() == records
    assert rows("SELECT id,link_id FROM transactions ORDER BY id") == links
    post(op="process_orbits")
    assert_result(request(), retired)
    records = tracking()
    prefs = case["preferences"]
    storage_path = BASE + "/storage"
    for complete in (True, False):
        payload = request(storage_path, dict(action="export", complete=complete, preferences=prefs))
        assert request(storage_path, dict(action="delete", confirm="DELETE")) == {"deleted": True}
        assert not tracking() and not request()["accounts"]
        info = request(storage_path, dict(action="restore", confirm="RESTORE", **payload))
        assert info["preferences"] == prefs
        restart()
        assert tracking() == records
        assert rows("SELECT id,link_id FROM transactions ORDER BY id") == links
        if not complete:
            assert not request()["historyCache"]["totals"]
            assert not rows("SELECT id FROM equity_history")
            repair()
        assert_result(request(), retired)
    # Mutate a valid number without changing the expected file.
    baseline["historyCache"]["totals"][day][0] += 0.01
    with pytest.raises(AssertionError):
        assert_result(baseline, retired)
    baseline["historyCache"]["totals"][day][0] = case["totals"][day]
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
            assert new["id"] == old["id"]
            defect("Public deletion redirected the saved milestone to a new goal")
        assert node["goalId"] is None
    else:
        assert request("/api/goals/")[0]["progress_percentage"] == 50
        request("/api/alerts/evaluate", {})
        messages = [a["message"] for a in request("/api/alerts/")]
        if len(messages) == 1 and "Original" in messages[0]:
            assert new["id"] == old["id"]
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
            assert request()["planner"]["revision"] == 1
        finally:
            release.set()
        response = pending.result()
    restart()
    if response.status_code == 200:
        assert cash() == 501
    current = request()["planner"]
    if current == dict(revision=0, months={}, templates=[]):
        assert response.status_code == 200
        defect("Concurrent deposit overwrote a committed planner month")
    assert current == {**plan, "revision": 1} and response.status_code in (200, 409)


probes = {
    "supported": lambda: asyncio.run(supported()),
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
