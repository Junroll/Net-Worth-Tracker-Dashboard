"""Read-only checks on the single-owner integer ledger, including embedded edges."""

import json
import math
import re
from collections import defaultdict
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from app.models.ledger import LedgerItemType
from app.services import planner
from app.services.books import Book, signed, trade_amount
from app.services.change_tracking import ENTITIES
from app.services.constellations import Graph
from app.services.portfolio import CASH, MARKETS


def require(ok):
    if not ok:
        raise ValueError("Inconsistent ledger data")


def document(raw, *, optional=True):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs))
        return obj

    value = json.loads(raw, object_pairs_hook=unique) if raw is not None else None
    require((optional and value is None) or isinstance(value, dict))
    return {} if value is None else value


def tracking(db, historical):
    require(not db.execute("PRAGMA foreign_key_check").fetchone())
    require(not db.execute("SELECT 1 FROM users WHERE id != 1").fetchone())
    if not historical or db.execute("PRAGMA table_info(maintenance_state)").fetchone():
        require(db.execute("SELECT id FROM maintenance_state").fetchall() == [(1,)])
    for table in (
        "accounts",
        "holdings",
        "goals",
        "scheduled_tasks",
        "user_settings",
        "constellation_maps",
        "alerts",
    ):
        require(not db.execute(f"SELECT 1 FROM {table} WHERE user_id IS NOT 1 LIMIT 1").fetchone())
    for table, key in ENTITIES.items():
        require(
            not db.execute(
                f"""SELECT 1 FROM {table} t LEFT JOIN lumen_records r
            ON r.entity=? AND r.local_id=t.{key} AND r.deleted=0
            WHERE r.record_id IS NULL OR t.{key}<=0 LIMIT 1""",
                (table,),
            ).fetchone()
        )
        require(
            not db.execute(
                f"""SELECT 1 FROM lumen_records r LEFT JOIN {table} t
            ON r.local_id=t.{key} WHERE r.entity=? AND r.deleted=0
            AND t.{key} IS NULL LIMIT 1""",
                (table,),
            ).fetchone()
        )
    if db.execute("SELECT 1 FROM lumen_records LIMIT 1").fetchone():
        require(db.execute("SELECT id FROM users").fetchall() == [(1,)])
    for uid, entity, key, rev, deleted, ack in db.execute("SELECT * FROM lumen_records"):
        require(re.fullmatch("[0-9a-f]{32}", uid))
        require(entity in ENTITIES or (entity == "goal_tracking" and deleted == 1))
        require(type(key) is int and key != 0 and deleted in (0, 1))
        require(type(rev) is int and type(ack) is int and rev >= 1 and 0 <= ack <= rev)
    if historical and not db.execute("PRAGMA table_info(exchange_rate_history)").fetchone():
        return
    for currency, day, rate in db.execute("SELECT currency,date,rate FROM exchange_rate_history"):
        require(re.fullmatch("[A-Z]{3}", currency) and 0 < rate < math.inf)
        require(date.fromisoformat(day).isoformat() == day)


def groups(db):
    items = {}
    members = defaultdict(list)
    for key, parent, category, raw, value, liability in db.execute(
        "SELECT id,account_id,category,attributes,value,is_liability FROM holdings"
    ):
        require(math.isfinite(value) and liability in (0, 1))
        items[key] = SimpleNamespace(
            category=LedgerItemType(category), attrs=document(raw), liability=liability, value=value
        )
        members[parent].append(key)
    result = {}
    for account, portfolio in db.execute("SELECT id,portfolio FROM accounts"):
        keys = members[account]
        require(portfolio in (0, 1) and (portfolio or len(keys) == 1))
        tag = f"a{account}" if portfolio else f"i{keys[0]}"
        result[tag] = keys
        for key in keys:
            items[key].tag = tag
    return items, result


def allocations(state, accounts, items):
    # Standalone cash accounts have Unallocated even before the first
    # custom bucket (or any account metadata) is saved by the dashboard.
    buckets = {
        tag: {0}
        for tag, keys in accounts.items()
        if tag.startswith("i") and items[keys[0]].category in CASH
    }
    for tag, info in state.items():
        if tag in ("northStar", "preferences") or re.fullmatch(r"tx[1-9]\d*", tag):
            continue
        require(tag in accounts and isinstance(info, dict))
        data = info.get("buckets")
        if data is None:
            continue
        require(tag in buckets)
        keys = buckets[tag]
        for bucket in data["items"]:
            key = bucket["key"]
            require(type(key) is int and key > 0 and key not in keys)
            keys.add(key)
        require(data["next"] > max(keys))
        for move in data["moves"]:
            require(move["from"] in keys and move["to"] in keys and move["from"] != move["to"])
            require(type(move["amount"]) is int and move["amount"] > 0)
    return buckets


def goal_links(db, accounts, buckets, items):
    targets = set()
    for key, revision, linked, raw, kind in db.execute(
        "SELECT id,revision,linked_item_id,tracking,goal_type FROM goals"
    ):
        require(type(revision) is int and revision >= 1)
        if kind == "TARGET_BALANCE":
            targets.add(key)
        data = document(raw)
        links = data.get("links", [])
        require(isinstance(links, list) and len(links) == len(set(links)))
        if data.get("kind"):
            require(bool(links) == (data["kind"] == "links"))
        for link in links:
            tag, sep, bucket = link.partition(":")
            require(tag in accounts and not any(items[i].liability for i in accounts[tag]))
            if sep:
                require(tag not in links and re.fullmatch("[1-9][0-9]*", bucket))
                require(int(bucket) in buckets.get(tag, ()))
        if linked is not None and links:
            require(links == [items[linked].tag])
        if data.get("kind") == "links" and len(links) == 1 and re.fullmatch(r"i\d+", links[0]):
            require(linked == accounts[links[0]][0])
    for revision, raw in db.execute("SELECT revision,data FROM constellation_maps"):
        require(type(revision) is int and revision >= 1)
        graph = Graph.model_validate(document(raw, optional=False))
        require(set(graph.free) <= {n.id for n in graph.nodes})
        for node in graph.nodes:
            if node.goalId is not None:
                require(node.kind == "goal" and node.goalId in targets)


def task_links(db, accounts, items):
    schedules = set()
    if not any(row[1] == "details" for row in db.execute("PRAGMA table_info(scheduled_tasks)")):
        return
    for asset, raw in db.execute("SELECT asset_id,details FROM scheduled_tasks"):
        data = document(raw)
        account = data.get("account")
        other = data.get("other")
        for tag in (account, other):
            if tag not in (None, ""):
                require(tag in accounts)
        if asset is not None and account:
            require(asset in accounts[account])
        if data.get("action") == "Transfer" and not data.get("template"):
            require(account and other and account != other)
        token = data.get("incomeId")
        if token:
            require(isinstance(token, str) and token not in schedules)
            require(account and account.startswith("i") and asset in accounts[account])
            require(items[asset].category in CASH)
            schedules.add(token)
        if "revision" in data:
            require(type(data["revision"]) is int and data["revision"] >= 1)
    # Receipt orbitId and planner orbit can outlive the schedule or refer to
    # earnings on a different account. Neither authorizes a future deposit.


def manual_links(items):
    hidden = {}
    seen = set()
    for item in items.values():
        remaining = {}
        for event in sorted(item.attrs.get("lumen_events", []), key=lambda e: e["date"]):
            key, kind = event["key"], event["type"]
            require(key.startswith("m") and key not in seen)
            seen.add(key)
            amount = Decimal(str(event["amount"]))
            require(amount.is_finite() and amount >= 0)
            date.fromisoformat(event["date"])
            if kind == "Statement":
                remaining[key] = amount
            ref = event.get("statement")
            if ref:
                require(kind == "Payment" and ref in remaining and remaining[ref] >= amount)
                remaining[ref] -= amount
            require(("cashTx" in event) == ("funding" in event))
            if "cashTx" in event:
                tx, source = event["cashTx"], event["funding"]
                require(type(tx) is int and type(source) is int and tx not in hidden)
                require(items[source].category in CASH and not items[source].liability)
                require(kind in ("Payment", "Repayment"))
                side = "WITHDRAW" if kind == "Payment" else "DEPOSIT"
                hidden[tx] = (key, source, side, event["date"], amount)
    return hidden


def check_pair(a, b):
    require(a.item != b.item and a.day == b.day)
    if b.kind in ("BUY", "SELL"):
        a, b = b, a
    if a.kind in ("BUY", "SELL"):
        require(b.kind == ("WITHDRAW" if a.kind == "BUY" else "DEPOSIT"))
        require(trade_amount(a.shares, a.price) == b.shares)
    else:
        require({a.kind, b.kind} == {"DEPOSIT", "WITHDRAW"})
        require(a.currency != b.currency or a.shares == b.shares)


def replay(db, items, state, buckets):
    annotations = {int(k[2:]): v for k, v in state.items() if re.fullmatch(r"tx[1-9]\d*", k)}
    hidden = manual_links(items)
    books = defaultdict(Book)
    pairs = {}
    for key, item, kind, qty, price, day, link in db.execute(
        "SELECT id,ledger_item_id,trade_type,shares,price,date,link_id "
        "FROM transactions ORDER BY date,id"
    ):
        holding = items[item]
        market = holding.category in MARKETS
        require(market or holding.category in CASH)
        require(kind in (("BUY", "SELL") if market else ("DEPOSIT", "WITHDRAW")))
        tx = SimpleNamespace(
            item=item,
            day=day,
            trade_type=kind,
            kind=kind,
            shares=Decimal(qty),
            price=Decimal(price),
            currency=holding.attrs.get("currency", "USD"),
        )
        require(date.fromisoformat(day).isoformat() == day)
        require(tx.shares.is_finite() and tx.shares > 0 and tx.price.is_finite())
        require(tx.price >= 0 if market else tx.price == 1)
        books[item].apply(tx)
        if link is not None:
            require(isinstance(link, str) and link and not holding.liability)
            if link in pairs:
                require(pairs[link] is not None)
                check_pair(pairs[link], tx)
                pairs[link] = None
            else:
                pairs[link] = tx
        info = annotations.pop(key, {})
        if info.get("type") or info.get("orbitId"):
            require(kind == "DEPOSIT" and not link and not info.get("hidden"))
        if key in hidden or info.get("hidden"):
            require(
                not link
                and hidden.pop(key, None) == (info.get("hidden"), item, kind, day, tx.shares)
            )
        parts = info.get("parts")
        if parts:
            require(holding.tag in buckets and len({k for k, _ in parts}) == len(parts))
            amount = signed(tx) * 100
            require(sum(v for _, v in parts) == amount)
            for k, value in parts:
                require(type(k) is int and k in buckets[holding.tag])
                require(type(value) is int and amount * value > 0)
    require(not annotations and not hidden and not any(pairs.values()))
    return dict(books)


def validate(db, *, historical=False):
    tracking(db, historical)
    items, accounts = groups(db)
    configs = db.execute("SELECT config FROM user_settings").fetchall()
    require(len(configs) <= 1)
    state = document(configs[0][0], optional=False).get("dashboard", {}) if configs else {}
    planner.read(state)
    buckets = allocations(state, accounts, items)
    goal_links(db, accounts, buckets, items)
    task_links(db, accounts, items)
    return replay(db, items, state, buckets)
