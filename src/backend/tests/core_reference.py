"""Explicit Python/Rust drill. No application imports outside reference_env's isolated child."""

import json
import re
import shutil
import sqlite3
import subprocess
import tempfile
from contextlib import closing
from copy import deepcopy
from pathlib import Path

import pytest
from reference_env import BACKEND, FIXTURE, replay
from reference_json import assert_json

CORE = BACKEND.parent / "lumen-core"
# Keep the fixture's fractional price token exact, independent of the SQL read.
CASE = json.loads(FIXTURE.read_text(), parse_float=str)


def python_projection(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("PRAGMA user_version").fetchone() == (1,)
        db.row_factory = sqlite3.Row

        def rows(sql, flag=None):
            result = [dict(row) for row in db.execute(sql)]
            if flag:
                for row in result:
                    assert row[flag] in (0, 1)
                    row[flag] = bool(row[flag])
            return result

        return {
            "accounts": rows("SELECT id,user_id,portfolio FROM accounts ORDER BY id", "portfolio"),
            "holdings": rows(
                "SELECT id,user_id,account_id,category,is_liability FROM holdings ORDER BY id",
                "is_liability",
            ),
            "transactions": rows(
                "SELECT id,ledger_item_id,trade_type,shares,price,date,link_id "
                "FROM transactions ORDER BY date,id"
            ),
            "records": rows(
                "SELECT record_id,entity,local_id,revision,deleted,acknowledged_revision "
                "FROM lumen_records WHERE entity IN ('accounts','holdings','transactions') "
                "ORDER BY entity,local_id,deleted,revision,acknowledged_revision,record_id",
                "deleted",
            ),
        }


def rust_target(*args):
    result = subprocess.run(
        ["cargo", "test", "--locked", "--test", "projection", "--", *args],
        cwd=CORE,
        stdout=subprocess.PIPE,
        check=True,
        timeout=300,
    )
    return json.loads(result.stdout)


def compare(folder, *, malformed=False):
    original = folder / "lumen.db"
    assert list(folder.iterdir()) == [original]
    copy = folder / "rust.db"
    shutil.copyfile(original, copy)
    before = original.read_bytes()
    if malformed:
        # Python's startup validator already rejected this exact snapshot in the child.
        assert_json(rust_target("--error-kind", copy), "Malformed")
    else:
        expected = python_projection(original)
        actual = rust_target("--snapshot", copy)
        assert_json(actual, expected)
        assert_json(rust_target("--snapshot", copy), actual)
    assert set(folder.iterdir()) == {original, copy}
    assert before == original.read_bytes() == copy.read_bytes()
    assert int.from_bytes(before[60:64], "big") == 1
    if not malformed:
        return actual, expected


def fields(rows, *keys):
    return [[row[key] for key in keys] for row in rows]


def pair(state):
    linked = [t for t in state["transactions"] if t["link_id"] is not None]
    assert_json([t["id"] for t in linked], [3, 4])
    first, second = linked
    assert re.fullmatch("[0-9a-f]{32}", first["link_id"])
    assert first["link_id"] == second["link_id"]
    return first["link_id"]


def check_facts(transfer, reversed_state, final):
    columns = ("id", "ledger_item_id", "trade_type", "shares")
    opening = CASE["orderedRows"][:2]
    assert_json(fields(transfer["transactions"], *columns), opening + CASE["transfer"]["legs"])
    assert_json(fields(reversed_state["transactions"], *columns), opening)
    assert all(t["link_id"] is None for t in reversed_state["transactions"])
    assert_json(fields(final["transactions"], *columns), CASE["orderedRows"])
    assert pair(transfer) != pair(final)
    assert_json([h["account_id"] for h in final["holdings"]], [1, 2, 3, 3])
    assert_json(fields(final["accounts"], "id", "portfolio"), [[1, False], [2, False], [3, True]])
    assert all(row["user_id"] == CASE["owner"] for row in final["accounts"] + final["holdings"])
    buy = next(body for _, body, *_ in CASE["steps"] if body.get("type") == "Buy")
    deposit = next(body for _, body, *_ in CASE["steps"] if body.get("type") == "Deposit")
    split, trade, cash = final["transactions"][2:5]
    assert_json(
        [split["date"], trade["date"], cash["date"]], [deposit["day"], buy["day"], buy["day"]]
    )
    assert_json(trade["price"], buy["price"])

    def record(state, key, deleted=False):
        [match] = [
            r
            for r in state["records"]
            if r["entity"] == "transactions" and r["local_id"] == key and r["deleted"] is deleted
        ]
        return match

    assert not any(r["deleted"] for r in transfer["records"])
    for original in transfer["records"]:
        for stage in (reversed_state, final):
            [same] = [r for r in stage["records"] if r["record_id"] == original["record_id"]]
            assert_json(
                fields([same], "entity", "local_id"), fields([original], "entity", "local_id")
            )
    for state in (reversed_state, final):
        tombstones = [r for r in state["records"] if r["deleted"]]
        assert_json(
            [
                [
                    r["entity"],
                    r["local_id"],
                    r["revision"],
                    int(r["deleted"]),
                    r["acknowledged_revision"],
                ]
                for r in tombstones
            ],
            CASE["afterTransfer"]["tombstones"],
        )
    for _, key, _, _, ack in CASE["afterTransfer"]["tombstones"]:
        old = record(transfer, key)
        assert_json([old["revision"], old["acknowledged_revision"]], [2, ack])
        retired = record(reversed_state, key, True)
        assert retired["record_id"] == old["record_id"]
        assert_json(record(final, key, True), retired)
        new = record(final, key)
        assert new["record_id"] != old["record_id"]
        assert_json([new["revision"], new["acknowledged_revision"]], [1, 0])


def controls(actual, expected):
    def reject(changed, path):
        with pytest.raises(AssertionError, match="^" + re.escape(path + ":")):
            assert_json(changed, expected)

    changed = deepcopy(actual)
    changed["transactions"][3]["shares"] = "0.51"
    reject(changed, "$.transactions[3].shares")
    changed = deepcopy(actual)
    changed["holdings"][3]["account_id"] = actual["accounts"][0]["id"]
    reject(changed, "$.holdings[3].account_id")
    changed = deepcopy(actual)
    changed["transactions"][4]["ledger_item_id"] = actual["holdings"][1]["id"]
    reject(changed, "$.transactions[4].ledger_item_id")
    changed = deepcopy(actual)
    tx = changed["transactions"]
    tx[0], tx[1] = tx[1], tx[0]
    reject(changed, "$.transactions[0].id")
    changed = deepcopy(actual)
    changed["accounts"][2]["portfolio"] = 1
    reject(changed, "$.accounts[2].portfolio")
    equivalent = deepcopy(dict(reversed(actual.items())))
    equivalent["accounts"][0]["id"] = 1.0
    assert_json(equivalent, expected)


def compatibility(root):
    prices = replay(root / "prices", "signed_zero")
    assert prices.returncode == 0, prices.stderr
    expected = ["-0.00", "-0", "-0E-12"]
    assert_json(json.loads(prices.stdout), expected)
    for name, values in (("single", expected[:1]), ("zeros", expected)):
        model, _ = compare(root / "prices" / name)
        assert_json([tx["price"] for tx in model["transactions"]], values)

    kinds = replay(root / "kinds", "categories")
    assert kinds.returncode == 0, kinds.stderr
    names = json.loads(kinds.stdout)
    # Category membership is unordered. Never reorder the ledger projection.
    assert_json(sorted(rust_target("--categories")), sorted(names))
    control, _ = compare(root / "kinds" / "vehicle")
    assert_json([h["category"] for h in control["holdings"]], ["VEHICLE"])
    assert_json(control["transactions"], [])
    for name in ("unknown", "empty"):
        compare(root / "kinds" / name, malformed=True)
    model, _ = compare(root / "kinds" / "categories")
    assert_json([h["category"] for h in model["holdings"]], ["VEHICLE", *names])
    assert_json(model["transactions"], [])
    print(f"Matched signed zeros, {len(names)} stored categories and two invalid categories.")


def run(folder):
    child = replay(folder, "core")
    assert child.returncode == 0, child.stderr
    states = []
    for stage in ("transfer", "reversed", "final"):
        actual, expected = compare(folder / stage)
        states.append(actual)
    check_facts(*states)
    controls(states[-1], expected)

    # Rename only random bits, once per ledger, preserving every repeated
    # reference across checkpoints and the exact order of every array.
    aliases = {}
    for state in states:
        for collection, key in (("records", "record_id"), ("transactions", "link_id")):
            for row in state[collection]:
                if row[key] is not None:
                    row[key] = aliases.setdefault(row[key], len(aliases))
    return states, set(aliases)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("The comparison requires assertions")
    with tempfile.TemporaryDirectory() as root:
        compatibility(Path(root))
        first, ids = run(Path(root) / "first")
        second, other = run(Path(root) / "second")
        assert ids.isdisjoint(other)
        assert_json(second, first)
        print("Matched 2 fresh ledgers, 3 checkpoints each, including reopens and controls.")
