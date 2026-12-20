"""Manage goal targets, contributions and progress in one versioned record."""

from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy.orm.attributes import flag_modified

from app.local import require
from app.models.goal import Goal, GoalType, TermLength
from app.services.books import decimal, money, today
from app.services.portfolio import MARKETS, native_currency, positions

METRICS = {
    "NET_WORTH": "worth",
    "TOTAL_NET_WORTH": "worth",
    "TOTAL_ASSETS": "assets",
    "TOTAL_INVESTMENTS": "invest",
    "INVESTMENTS": "invest",
    "INVESTMENT_ACCOUNTS": "invest",
    "TOTAL_INVESTED": "invest",
}
METRIC_KEYS = {"worth": "NET_WORTH", "invest": "TOTAL_INVESTMENTS", "assets": "TOTAL_ASSETS"}
ICONS = {
    "worth": "layers",
    "invest": "chart-no-axes-combined",
    "manual": "pencil",
    "assets": "wallet",
}


class GoalCommand(BaseModel):
    rates: dict[str, Decimal] = Field(default_factory=dict, max_length=200)
    action: Literal["save", "archive", "restore", "fulfill", "delete", "add", "observe"]
    id: int = 0
    revision: int = 0
    name: str = Field("", max_length=100)
    kind: Literal["links", "worth", "invest", "manual", "assets"] = "links"
    links: list[str] = Field(default_factory=list, max_length=500)
    priority: int = Field(1, ge=0, le=2)
    amount: Decimal = Field(0, ge=0, le=10**12, decimal_places=2)
    pace: Decimal = Field(0, ge=0, le=10**12, decimal_places=2)
    due: date | None = None
    annual: bool = False
    day: date = Field(default_factory=today)


def targets(db, user):
    return (
        db.query(Goal).filter_by(user_id=user, goal_type=GoalType.TARGET_BALANCE).order_by(Goal.id)
    )


def describe(g, item_keys):
    data = g.tracking or {}
    links = data.get("links", [])
    kind = data.get("kind")
    if not kind:
        if g.linked_metric:
            kind = METRICS.get(g.linked_metric.upper(), "review")
        elif g.linked_item_id in item_keys:
            kind = "links"
            links = [item_keys[g.linked_item_id]]
        else:
            kind = "manual" if g.linked_item_id is None else "review"
    first = data.get("first")
    if (
        first
        and data.get("annual")
        and not data.get("fulfilled")
        and first[:4] != str(today().year)
    ):
        first = None
    return dict(
        id=g.id,
        revision=g.revision if g.tracking is not None else 0,
        name=g.title,
        kind=kind,
        links=links,
        target=g.target_amount,
        due=data.get("due", str(g.target_date.date())),
        p=data.get("priority", 1),
        pace=data.get("pace", 0),
        annual=data.get("annual", False),
        entries=data.get("entries", []),
        archived=data.get("archived", False),
        fulfilled=data.get("fulfilled"),
        frozen=data.get("frozen"),
        first=first,
        icon=data.get("icon", ICONS.get(kind, "target")),
        constellation=data.get("constellation", False),
        color=g.id - 1,
    )


def rows(db, user, groups):
    item_keys = {item.id: key for key, items in groups.items() for item in items}
    return [describe(g, item_keys) for g in targets(db, user) if g.target_amount > 0]


def guard_removal(db, user, groups, key, bucket=0):
    for g in rows(db, user, groups):
        for link in g["links"]:
            matches = link == f"{key}:{bucket}" if bucket else link.split(":")[0] == key
            require(
                not matches,
                f"Linked to goal “{g['name']}”. Keep it archived or remove the goal link first.",
            )


def validate_links(c, groups, state):
    links = set(c.links)
    require(
        bool(links) == (c.kind == "links") and len(links) == len(c.links),
        "Check your goal sources.",
    )
    for link in links:
        key, sep, bucket = link.partition(":")
        meta = state.get(key, {})
        require(
            key in groups
            and not meta.get("closed")
            and not any(x.is_liability for x in groups[key]),
            "Choose active asset accounts.",
        )
        if sep:
            require(key not in links, "Choose the account or its buckets, not both.")
            require(
                any(
                    str(b["key"]) == bucket and not b.get("closed")
                    for b in meta.get("buckets", {}).get("items", [])
                ),
                "Bucket unavailable.",
            )


def current(db, data, groups, state, rates=None):
    kind = data["kind"]
    if kind == "manual":
        return sum(
            (
                decimal(e["amount"])
                for e in data["entries"]
                if not data["annual"] or e["date"][:4] == str(today().year)
            ),
            Decimal(0),
        )
    require(kind != "review", "Choose a tracking source first.")
    if kind == "links":
        links = data["links"]
    else:
        links = []
        for key, items in groups.items():
            meta = state.get(key, {})
            if meta.get("closed"):
                continue
            if kind == "invest":
                if key.startswith("a") or any(x.category in MARKETS for x in items):
                    links.append(key)
            elif meta.get("include", True):
                links.append(key)
    keys = {x.partition(":")[0] for x in links}
    require(keys <= groups.keys(), "A goal source is missing.")
    amounts = {
        p.item.id: money(p.value)
        for p in positions(db, [item for key in keys for item in groups[key]])
    }
    total = Decimal(0)
    balances = {}
    for link in links:
        key, sep, bucket = link.partition(":")
        items = groups[key]
        code = native_currency(items[0]) if items else "USD"
        rate = Decimal(1) if code == "USD" else (rates or {}).get(code)
        if not rate or not rate.is_finite() or rate <= 0:
            return None
        if sep:
            from app.services.buckets import replay

            if key not in balances:
                balances[key] = replay(db, state, items[0], state[key]["buckets"])
            total += Decimal(balances[key][int(bucket)]) / 100 / rate
        else:
            for item in items:
                if item.is_liability and kind == "assets":
                    continue
                total += (
                    amounts[item.id] / rate * (-1 if item.is_liability and kind == "worth" else 1)
                )
    return total


def change(db, c, user, groups, state):
    keys = {item.id: key for key, items in groups.items() for item in items}
    if c.id:
        g = targets(db, user).filter(Goal.id == c.id).first()
        require(g, "Goal unavailable.")
        view = describe(g, keys)
        require(c.revision == view["revision"], "Goal changed. Refresh before trying again.")
        if c.action == "delete":
            db.delete(g)
            return c.id
        data = dict(g.tracking or {})
        if c.action in ("archive", "restore"):
            data["archived"] = c.action == "archive"
        else:
            require(not view["archived"] and not view["fulfilled"], "Goal is closed.")
    else:
        require(c.action == "save", "Select a goal.")
        g = Goal(user_id=user, goal_type=GoalType.TARGET_BALANCE, term_length=TermLength.LONG_TERM)
        db.add(g)
        data = {}
    if c.action == "save":
        require(c.name.strip() and c.amount > 0, "Enter a name and positive target.")
        validate_links(c, groups, state)
        require(not c.annual or c.kind == "manual", "Annual resets require manual tracking.")
        require(
            not data.get("entries") or c.kind == "manual",
            "Keep manual tracking for recorded contributions.",
        )
        if not c.id or (view["kind"], view["links"], view["target"], view["annual"]) != (
            c.kind,
            c.links,
            float(c.amount),
            c.annual,
        ):
            data.pop("first", None)
        g.title = c.name.strip()
        g.target_amount = float(c.amount)
        # Legacy column is non-null. The extension distinguishes an optional deadline.
        g.target_date = datetime.combine(c.due or date.max, time.min)
        g.linked_metric = METRIC_KEYS.get(c.kind)
        g.linked_item_id = None
        if len(c.links) == 1 and c.links[0].startswith("i") and ":" not in c.links[0]:
            g.linked_item_id = groups[c.links[0]][0].id
        data.update(
            kind=c.kind,
            links=c.links,
            priority=c.priority,
            annual=c.annual,
            pace=float(c.pace),
            due=str(c.due) if c.due else None,
        )
    elif c.action == "add":
        require(
            view["kind"] == "manual" and c.amount > 0 and c.day <= today(),
            "Check the contribution amount and date.",
        )
        data["entries"] = sorted(
            [*view["entries"], dict(date=str(c.day), amount=float(c.amount))],
            key=lambda e: e["date"],
        )
    g.tracking = data
    if c.action == "save":
        flag_modified(g, "tracking")
    db.flush()
    if c.action in ("save", "add", "fulfill", "observe"):
        data = dict(data)
        view = describe(g, keys)
        amount = current(db, view, groups, state, c.rates)
        if amount is None:
            require(c.action == "save", "Refresh exchange rates before confirming this goal.")
            return g.id
        amount = money(amount)
        reached = amount >= money(g.target_amount)
        if c.action == "fulfill":
            require(reached, "The goal balance is below its target.")
            data.update(fulfilled=str(today()), frozen=float(amount))
        if reached and not view["first"]:
            data["first"] = str(today())
        g.tracking = data
    return g.id
