"""Virtual cash allocations. Only the ledger changes the account's actual balance."""

from collections import defaultdict
from copy import deepcopy

from app.local import require
from app.models.transaction import Transaction
from app.services.books import money, signed, today
from app.services.portfolio import CASH
from app.services.transactions import parse_day

ICONS = {
    "shield-check",
    "car",
    "plane",
    "house",
    "graduation-cap",
    "gift",
    "wallet",
    "heart",
    "shopping-bag",
    "umbrella",
}


def available(data, day):
    return {
        0,
        *(b["key"] for b in data.get("items", []) if not b.get("closed") and b["created"] <= day),
    }


def validate_parts(meta, parts, amount, day):
    if not parts:
        return
    allowed = available(meta.get("buckets", {}), str(day))
    require(
        len(set(k for k, _ in parts)) == len(parts)
        and all(k in allowed and v * amount > 0 for k, v in parts),
        "Choose available buckets and positive allocations.",
    )
    require(
        sum(v for _, v in parts) == amount * 100, "Bucket allocations must match the transaction."
    )


def replay(db, state, item, data):
    """Validate end-of-day balances, including later dates affected by backdating."""
    changes = defaultdict(lambda: defaultdict(int))
    rows = db.query(Transaction).filter_by(ledger_item_id=item.id).all()
    for tx in rows:
        delta = changes[str(tx.date)]
        delta[0] += int(money(signed(tx)) * 100)
        for key, value in state.get(f"tx{tx.id}", {}).get("parts", []):
            if key:
                delta[key] += value
                delta[0] -= value
    for move in data["moves"]:
        delta = changes[move["date"]]
        delta[move["from"]] -= move["amount"]
        delta[move["to"]] += move["amount"]
    balances = defaultdict(int)
    if not rows:
        balances[0] = int(money(item.value) * 100)
    names = {0: "Unallocated", **{b["key"]: b["name"] for b in data["items"]}}
    for day, delta in sorted(changes.items()):
        for k, v in delta.items():
            balances[k] += v
            require(
                balances[k] >= 0,
                f"{names[k]} is short by ${-balances[k] / 100:,.2f} on {day}. Adjust the split.",
            )
    for b in data["items"]:
        require(
            not b.get("closed") or not balances[b["key"]],
            "This would change an archived bucket balance.",
        )
    return balances


def validate_accounts(db, state, groups, keys):
    for key in keys:
        data = state.get(key, {}).get("buckets")
        if data and data["items"]:
            replay(db, state, groups[key][0], data)


def change(db, state, items, c):
    meta = dict(state.get(c.key, {}))
    require(
        c.key.startswith("i")
        and len(items) == 1
        and items[0].category in CASH
        and not meta.get("closed"),
        "Choose an open cash account.",
    )
    item = items[0]
    data = deepcopy(meta.get("buckets", {"items": [], "next": 1, "moves": []}))
    day = str(parse_day(c.day))
    b = next((x for x in data["items"] if x["key"] == c.bucket), None)
    if c.action in ("edit", "archive", "delete"):
        require(b and (not b.get("closed") or c.action == "delete"), "Bucket unavailable.")
    if c.action in ("create", "edit"):
        name = c.name.strip()
        require(
            0 < len(name) <= 32
            and name.casefold() != "unallocated"
            and all(
                x is b or x.get("closed") or x["name"].casefold() != name.casefold()
                for x in data["items"]
            ),
            "Enter a unique bucket name.",
        )
        require(c.icon in ICONS, "Choose a bucket icon.")
        if c.action == "create":
            opened = meta.get("start") or (item.attributes or {}).get("date_purchased")
            require(not opened or day >= str(opened)[:10], "Choose a date after account opening.")
            b = {"key": data["next"], "created": day}
            data["next"] += 1
            data["items"].append(b)
            if c.amount:
                data["moves"].append(
                    {"from": 0, "to": b["key"], "amount": int(c.amount * 100), "date": day}
                )
        else:
            data["items"].remove(b)
            data["items"].insert(c.position, b)
        b.update(name=name, icon=c.icon, color=c.color)
    elif c.action == "move":
        require(
            c.amount and c.origin != c.target and {c.origin, c.target} <= available(data, day),
            "Choose two different buckets available on that date and a positive amount.",
        )
        data["moves"].append(
            {"from": c.origin, "to": c.target, "amount": int(c.amount * 100), "date": day}
        )
    elif c.action == "restore":
        require(b and b.get("closed"), "Archived bucket unavailable.")
        require(
            all(
                x.get("closed") or x["name"].casefold() != b["name"].casefold()
                for x in data["items"]
            ),
            "An active bucket has this name.",
        )
        b.pop("closed")
    elif c.action == "archive":
        value = replay(db, state, item, data)[c.bucket]
        b["closed"] = str(today())
        if value:
            data["moves"].append({"from": c.bucket, "to": 0, "amount": value, "date": b["closed"]})
    elif c.action == "delete":
        data["items"].remove(b)
        for move in data["moves"]:
            for side in ("from", "to"):
                if move[side] == c.bucket:
                    move[side] = 0
        data["moves"] = [m for m in data["moves"] if m["from"] != m["to"]]
        for (tid,) in db.query(Transaction.id).filter_by(ledger_item_id=item.id):
            key = f"tx{tid}"
            info = state.get(key, {})
            parts = dict(info.get("parts", []))
            if c.bucket in parts:
                parts[0] = parts.get(0, 0) + parts.pop(c.bucket)
                state[key] = {**info, "parts": list(parts.items())}
    else:
        require(False, "Unknown bucket action.")
    replay(db, state, item, data)
    state[c.key] = {**meta, "buckets": data}
