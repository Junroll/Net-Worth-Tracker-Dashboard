"""Account-level mutations. Each request commits all linked entries together."""

from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.orm.exc import StaleDataError

from app.database import get_db
from app.models.account import Account
from app.models.crypto import CryptoHistory
from app.models.equity import EquityHistory
from app.models.goal import Goal, GoalTracking, GoalType, TermLength
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as K
from app.models.scheduled_task import RecurrenceType, ScheduledTask
from app.models.transaction import TradeType as T
from app.models.transaction import Transaction
from app.models.user import User
from app.routes.ledger import background_fetch_crypto_ticker, background_fetch_ticker
from app.services import buckets, constellations, goal_tracking
from app.services.books import decimal, money, signed, today
from app.services.dashboard import (
    SYMBOL,
    USER,
    can_classify,
    check,
    groups,
    save_settings,
    settings,
    snapshot,
)
from app.services.portfolio import CASH, MARKETS
from app.services.transactions import parse_day, record, remove

router = APIRouter()
EARNED = {"Paycheck", "Freelance / Contract", "Other income"}
INFLOWS = EARNED | {"Deposit", "Interest", "Dividend"}
INV = {
    "Brokerage",
    "Roth IRA",
    "Traditional IRA",
    "401(k)",
    "Roth 401(k)",
    "Crypto",
    "529 Plan",
    "Other investment",
}
CATEGORIES = {
    "Checking": K.CASH_CHECKING,
    "Savings": K.CASH_SAVINGS,
    "Physical cash": K.CASH_CHECKING,
    "Other cash": K.CASH_CHECKING,
    "Loan": K.CUSTOM_LIABILITY,
    "Other liability": K.CUSTOM_LIABILITY,
    "Credit card": K.CREDIT_CARD,
    "Property": K.REAL_ESTATE,
    "Vehicle": K.VEHICLE,
    "Money owed to me": K.CUSTOM_ASSET,
    "Other asset": K.CUSTOM_ASSET,
}


class Command(BaseModel):
    op: Literal[
        "bucket",
        "create",
        "edit",
        "confirm",
        "transaction",
        "classify",
        "link_payment",
        "delete",
        "delete_account",
        "archive_account",
        "preferences",
        "goal",
        "task",
        "complete",
    ]
    key: str = ""
    keys: list[str] = Field(default_factory=list, max_length=500)
    source: str | None = Field(None, max_length=100)
    other: str = ""
    name: str = Field("", max_length=100)
    type: str = ""
    bank: str = Field("", max_length=100)
    customLabel: str = Field("", max_length=60)
    apyEffective: date | None = None
    apy: float | None = Field(None, ge=0, allow_inf_nan=False)
    include: bool = True
    visible: bool = True
    remind: int = Field(30, ge=0, le=3650)
    closed: bool = False
    day: date = Field(default_factory=today)
    amount: Decimal = Field(Decimal(0), ge=0, le=10**12, decimal_places=2)
    stocks: dict[str, tuple[Decimal, Decimal]] = Field(default_factory=dict)
    symbol: str = ""
    units: Decimal = Field(Decimal(0), ge=0, le=10**12)
    price: Decimal = Field(Decimal(0), ge=0, le=10**12)
    statement: str = ""
    payment: str = ""
    note: str = Field("", max_length=200)
    internal: bool = False
    pinned: bool = False
    bubbles: bool = False
    task: int = 0
    completed: bool = False
    action: str = ""
    bucket: int = 0
    position: int = Field(0, ge=0)
    origin: int = 0
    target: int = 0
    icon: str = "wallet"
    color: str = Field("#b49aff", pattern=r"^#[a-fA-F0-9]{6}$")
    parts: list[tuple[StrictInt, StrictInt]] = Field(default_factory=list)
    otherParts: list[tuple[StrictInt, StrictInt]] = Field(default_factory=list)


@router.get("")
def read(db: Session = Depends(get_db), since_quotes: str | None = None):
    # Heartbeats append rows. Read both indexed high-water marks before the
    # snapshot so a concurrent commit can never be marked as already seen.
    equity, crypto = db.execute(
        select(
            select(func.max(EquityHistory.id)).scalar_subquery(),
            select(func.max(CryptoHistory.id)).scalar_subquery(),
        )
    ).one()
    version = f"{today()}-{equity or 0}-{crypto or 0}"
    if since_quotes == version:
        return Response(status_code=204)
    return {**snapshot(db), "quoteVersion": version}


def holding(db, items, key, name, kind, day, **attrs):
    if key.startswith("a"):
        attrs["account_id"] = int(key[1:])
    item = LedgerItem(
        user_id=USER,
        category=kind,
        name=name,
        value=0,
        current_price=attrs.get("purchase_price", 1),
        is_liability=int(kind in {K.CREDIT_CARD, K.CUSTOM_LIABILITY}),
        attributes=dict(type=kind.value, date_purchased=str(day), **attrs),
    )
    db.add(item)
    db.flush()
    items.append(item)
    return item


def cash_item(items):
    rows = [x for x in items if x.category in CASH]
    check(len(rows) == 1, "Select an account with one cash balance.")
    return rows[0]


def add_trade(db, items, key, typ, s, q, p, day, fund, sell, bg):
    check(
        SYMBOL.fullmatch(s) and 0 < q <= 10**12 and 0 < p <= 10**12,
        "Check the ticker, units and price.",
    )
    matches = [
        x
        for x in items
        if x.category in MARKETS and (x.attributes or {}).get("ticker", "").upper() == s
    ]
    check(
        len(matches) <= 1, "Multiple ledger entries share this ticker. Resolve them before trading."
    )
    if matches:
        item = matches[0]
    else:
        check(
            not sell and key.startswith("a"),
            "Choose a grouped investment account for a new holding.",
        )
        kind = K.CRYPTO if typ == "Crypto" else K.EQUITY
        item = holding(db, items, key, s, kind, day, ticker=s, holdings=0, purchase_price=float(p))
        bg.add_task(
            background_fetch_crypto_ticker if kind == K.CRYPTO else background_fetch_ticker, s
        )
    return record(db, item, T.SELL if sell else T.BUY, q, p, day, fund)


def revalue(item, events):
    attrs = item.attributes or {}
    opening = attrs.get("lumen_opening", item.value)
    value = decimal(opening)
    remaining = {}
    for e in sorted(events, key=lambda x: x["date"]):
        amt = decimal(e["amount"])
        if e["type"] == "Statement":
            remaining[e["key"]] = amt
        elif e.get("statement"):
            ref = e["statement"]
            check(
                ref in remaining and amt <= remaining[ref],
                "Check the statement date and remaining amount.",
            )
            remaining[ref] -= amt
        if e["type"] == "Valuation":
            value = amt
        elif e["type"] in ("Statement", "Charge", "Borrow"):
            value += amt
        else:
            value -= amt
        check(value >= 0, "This change would leave a negative balance on " + e["date"])
    item.attributes = {**attrs, "lumen_opening": opening, "lumen_events": events}
    item.value = float(value)


def visible_transaction(db, state, key):
    check(key.startswith("t") and key[1:].isdigit(), "Invalid transaction.")
    tx = (
        db.query(Transaction)
        .join(LedgerItem)
        .filter(LedgerItem.user_id == USER, Transaction.id == int(key[1:]))
        .first()
    )
    check(
        tx is not None and not state.get("tx" + str(tx.id), {}).get("hidden"),
        "Transaction unavailable.",
    )
    return tx


def erase_account(db, state, key, items, parent):
    """Validate all dependencies before removing any part of a user-scoped group."""
    ids = {item.id for item in items}
    if ids:
        check(
            not db.query(Goal.id).filter(Goal.linked_item_id.in_(ids)).first(),
            "This account has linked goals. Archive it to keep its history.",
        )
        check(
            not db.query(ScheduledTask.id).filter(ScheduledTask.asset_id.in_(ids)).first(),
            "This account has linked tasks. Archive it to keep its history.",
        )
        txs = db.query(Transaction).filter(Transaction.ledger_item_id.in_(ids))
        links = txs.with_entities(Transaction.link_id).filter(Transaction.link_id.isnot(None))
        external = (
            db.query(Transaction.id)
            .filter(Transaction.link_id.in_(links), ~Transaction.ledger_item_id.in_(ids))
            .first()
        )
        check(not external, "This account has linked transfers or trades. Consider archiving it.")
        tags = ["tx" + str(tx_id) for (tx_id,) in txs.with_entities(Transaction.id)]
        check(
            not any(state.get(tag, {}).get("hidden") for tag in tags)
            and not any(
                e.get("cashTx")
                for item in items
                for e in (item.attributes or {}).get("lumen_events", [])
            ),
            "This account has linked payments. Consider archiving it.",
        )
        for tag in tags:
            state.pop(tag, None)
        # Explicit child-first deletes also work when SQLite foreign keys are disabled.
        txs.delete(synchronize_session=False)
        db.query(LedgerItem).filter(LedgerItem.user_id == USER, LedgerItem.id.in_(ids)).delete(
            synchronize_session=False
        )
    if parent is not None:
        db.delete(parent)
    state.pop(key, None)


def erase(db, state, by_key, key):
    if key.startswith("t") and key[1:].isdigit():
        tx = visible_transaction(db, state, key)
        related = (
            [tx]
            if not tx.link_id
            else db.query(Transaction)
            .join(LedgerItem)
            .filter(LedgerItem.user_id == USER, Transaction.link_id == tx.link_id)
            .all()
        )
        for row in related:
            state.pop("tx" + str(row.id), None)
        remove(db, tx)
        return
    for items in by_key.values():
        for item in items:
            events = list((item.attributes or {}).get("lumen_events", []))
            for e in events:
                if e["key"] != key:
                    continue
                if "cashTx" in e:
                    tx = (
                        db.query(Transaction)
                        .join(LedgerItem)
                        .filter(
                            LedgerItem.user_id == USER,
                            Transaction.id == e["cashTx"],
                            Transaction.ledger_item_id == e["funding"],
                        )
                        .first()
                    )
                    check(
                        tx and state.get("tx" + str(tx.id), {}).get("hidden") == key,
                        "Linked transaction unavailable.",
                    )
                    state.pop("tx" + str(tx.id))
                    remove(db, tx)
                check(
                    not any(x.get("statement") == key for x in events),
                    "Unlink its payments before deleting this statement.",
                )
                events.remove(e)
                revalue(item, events)
                return
    raise HTTPException(404, "Transaction unavailable.")


@router.post("/goals")
def update_goal(c: goal_tracking.GoalCommand, db: Session = Depends(get_db)):
    try:
        if not db.get(User, USER):
            db.add(User(id=USER))
            db.flush()
        _, state = settings(db)
        _, accounts = groups(db)
        goal_id = goal_tracking.change(db, c, USER, accounts, state)
        if c.action == "delete":
            constellations.detach(db, USER, goal_id)
        db.flush()
        tracked = db.get(GoalTracking, goal_id) if c.action != "delete" else None
        revision = tracked.revision if tracked else 0
        first = tracked.data.get("first") if tracked else None
        db.commit()
        return {"id": goal_id, "revision": revision, "first": first}
    except StaleDataError as exc:
        db.rollback()
        raise HTTPException(409, "Goal changed. Refresh and try again.") from exc
    except Exception:
        db.rollback()
        raise


@router.post("")
def write(c: Command, bg: BackgroundTasks, db: Session = Depends(get_db)):
    try:
        key = apply(db, c, bg)
        db.commit()
        return {"key": key}
    except Exception:
        db.rollback()
        raise


def apply(db, c, bg):
    # Initialize only an empty local owner on the first explicit write.
    if not db.get(User, USER):
        db.add(User(id=USER))
        db.flush()
    row, state = settings(db)
    parents, by_key = groups(db)
    key = c.key
    if c.op not in ("create", "preferences", "classify", "delete", "task", "complete"):
        check(key in by_key, "Account unavailable. Refresh the dashboard.")
    items = by_key.get(key, [])
    meta = dict(state.get(key, {}))
    if c.op in ("create", "edit", "task", "goal"):
        check(c.name.strip(), "Enter a name.")
    if c.op == "bucket":
        if c.action == "delete" and c.bucket:
            goal_tracking.guard_removal(db, USER, by_key, key, c.bucket)
        buckets.change(db, state, items, c)
    elif c.op == "preferences":
        state["preferences"] = {"bubbles": c.bubbles, "pinned": c.pinned}
    elif c.op == "link_payment":
        check(len(items) == 1 and items[0].category == K.CREDIT_CARD, "Choose a credit card.")
        item = items[0]
        events = [dict(e) for e in (item.attributes or {}).get("lumen_events", [])]
        payment = next(
            (e for e in events if e["key"] == c.payment and e["type"] == "Payment"), None
        )
        check(payment, "Payment unavailable.")
        if c.statement:
            payment["statement"] = c.statement
        else:
            payment.pop("statement", None)
        revalue(item, events)
    elif c.op == "classify":
        keys = c.keys or [key]
        check(c.type in INFLOWS and not (key and c.keys), "Check the classification request.")
        check(
            all(
                k.startswith("t") and k[1:].isascii() and k[1:].isdigit() and len(k) <= 19
                for k in keys
            ),
            "Invalid transaction.",
        )
        # Load the batch in one query. Reject stale, duplicate or ineligible entries together.
        entries = (
            db.query(Transaction)
            .join(LedgerItem)
            .options(joinedload(Transaction.ledger_item))
            .filter(LedgerItem.user_id == USER, Transaction.id.in_([int(k[1:]) for k in keys]))
            .all()
        )
        check(len(entries) == len(keys), "Selection changed. Refresh and try again.")
        for tx in entries:
            tag = "tx" + str(tx.id)
            info = dict(state.get(tag, {}))
            check(
                not info.get("hidden") and can_classify(tx, tx.ledger_item),
                "Only standalone deposits can be reclassified.",
            )
            if c.type in ("Interest", "Dividend"):
                info.pop("parts", None)
            info["type"] = c.type
            if c.type not in EARNED:
                info.pop("source", None)
            elif c.source is not None:
                info["source"] = c.source.strip()
            state[tag] = info
    elif c.op == "delete":
        erase(db, state, by_key, key)
    elif c.op == "delete_account":
        goal_tracking.guard_removal(db, USER, by_key, key)
        erase_account(db, state, key, items, parents.get(key))
    elif c.op == "task":
        db.add(
            ScheduledTask(
                title=c.name,
                user_id=USER,
                recurrence=RecurrenceType.ONE_TIME,
                next_due=datetime.combine(c.day, time.min),
            )
        )
    elif c.op == "complete":
        task = db.query(ScheduledTask).filter_by(user_id=USER, id=c.task).first()
        check(task, "Task unavailable.")
        task.completed = c.completed
    elif c.op == "goal":
        check(items and c.amount > 0, "Choose a funded account and a positive target.")
        db.add(
            Goal(
                user_id=USER,
                title=c.name,
                goal_type=GoalType.TARGET_BALANCE,
                term_length=TermLength.LONG_TERM,
                target_amount=float(c.amount),
                target_date=datetime.combine(c.day, time.min),
                linked_item_id=items[0].id,
            )
        )
    elif c.op in ("create", "edit"):
        if c.op == "create":
            day = parse_day(c.day)
            check(c.type in INV or c.type in CATEGORIES, "Unknown account type.")
            check(not c.stocks or c.type in INV, "Choose an investment account.")
            if c.type in INV:
                parent = Account(user_id=USER, name=c.name)
                db.add(parent)
                db.flush()
                key = f"a{parent.id}"
                kind = K.CASH_CHECKING
            else:
                kind = CATEGORIES[c.type]
            item = holding(db, items, key, c.name, kind, day, institution=c.bank, apy=c.apy or 0)
            if c.type not in INV:
                key = f"i{item.id}"
            if kind in CASH:
                if c.amount:
                    record(db, item, T.DEPOSIT, c.amount, 1, day, opening=True)
            else:
                item.value = float(c.amount)
            for s, (units, price) in c.stocks.items():
                add_trade(db, items, key, c.type, s, units, price, day, None, False, bg)
            meta = {"type": c.type, "start": str(day), "checked": str(today())}
            if c.type in ("Checking", "Savings") and c.apy is not None:
                meta["apyHistory"] = {str(day): c.apy}
        else:
            (parents.get(key) or items[0]).name = c.name
            if c.apy is not None:
                check(
                    key not in parents and len(items) == 1 and items[0].category in CASH,
                    "Choose a bank account.",
                )
                item = items[0]
                attrs = item.attributes or {}
                if c.apyEffective is not None or c.apy != attrs.get("apy"):
                    effective = c.apyEffective or today()
                    opened = meta.get("start") or attrs.get("date_purchased")
                    check(
                        effective <= today() and (not opened or str(effective) >= str(opened)[:10]),
                        "Choose an effective date between account opening and today.",
                    )
                    rates = dict(meta.get("apyHistory", {}))
                    if not rates and attrs.get("apy") is not None:
                        meta["undatedApy"] = attrs["apy"]
                    rates[str(effective)] = c.apy
                    meta["apyHistory"] = rates
                    item.attributes = {**attrs, "apy": rates[max(rates)]}
        meta.update(
            bank=c.bank,
            customLabel=c.customLabel,
            include=c.include,
            visible=c.visible,
            remind=c.remind,
            closed=(meta.get("closed") or str(today())) if c.closed else None,
        )
        state[key] = meta
    elif c.op == "archive_account":
        state[key] = {**meta, "closed": (meta.get("closed") or str(today())) if c.closed else None}
    elif c.op == "confirm":
        state[key] = {**meta, "checked": str(today())}
    else:
        day = parse_day(c.day)
        check(
            not meta.get("closed") and str(day) >= meta.get("start", ""),
            "Check the account opening or closing date.",
        )
        check(c.amount > 0 or c.type == "Valuation", "Enter a positive amount.")
        if (
            key in parents
            and not any(i.category in CASH for i in items)
            and (c.internal or c.type in INFLOWS | {"Withdraw"})
        ):
            holding(db, items, key, parents[key].name, K.CASH_CHECKING, day)
        fund = None
        if c.internal:
            fund = cash_item(items).id
        if c.other:
            check(
                c.other != key and c.other in by_key and not state.get(c.other, {}).get("closed"),
                "Choose another active account.",
            )
            fund = cash_item(by_key[c.other]).id
        if c.parts:
            check(
                key not in parents and c.type in EARNED | {"Deposit", "Transfer", "Withdraw"},
                "Invalid bucket allocation.",
            )
            buckets.validate_parts(
                meta, c.parts, -c.amount if c.type in ("Transfer", "Withdraw") else c.amount, day
            )
        if c.otherParts:
            check(
                c.type == "Transfer" and c.other and c.other not in parents,
                "Choose a receiving cash account.",
            )
            buckets.validate_parts(state.get(c.other, {}), c.otherParts, c.amount, day)
        if c.type in ("Buy", "Sell"):
            check(money(c.units * c.price) == c.amount, "Units and price do not match the total.")
            typ = meta.get("type") or (
                "Crypto" if any(i.category == K.CRYPTO for i in items) else "Brokerage"
            )
            tx = add_trade(
                db, items, key, typ, c.symbol, c.units, c.price, day, fund, c.type == "Sell", bg
            )
        elif any(i.category in CASH for i in items):
            item = cash_item(items)
            check(
                c.type in INFLOWS | {"Transfer", "Withdraw", "Valuation"},
                "Choose a cash transaction.",
            )
            amount = c.amount
            if c.type == "Valuation":
                rows = db.query(Transaction).filter_by(ledger_item_id=item.id).all()
                amount -= (
                    sum(signed(t) for t in rows if t.date <= day) if rows else decimal(item.value)
                )
                check(amount, "Balance already matches. Use Confirm balance.")
            tx = record(
                db,
                item,
                T.WITHDRAW if c.type in ("Transfer", "Withdraw") or amount < 0 else T.DEPOSIT,
                abs(amount),
                1,
                day,
            )
            if c.type == "Transfer":
                check(c.other, "Select a destination.")
                dest = cash_item(by_key[c.other])
                paired = record(db, dest, T.DEPOSIT, amount, 1, day)
                paired.link_id = tx.link_id = uuid4().hex
                if c.otherParts:
                    state[f"tx{paired.id}"] = {"parts": c.otherParts}
        else:
            check(len(items) == 1 and items[0].category not in MARKETS, "Invalid account type.")
            item = items[0]
            if item.category == K.CREDIT_CARD:
                check(
                    c.type in {"Statement", "Charge", "Payment", "Valuation"},
                    "Invalid card transaction.",
                )
            else:
                check(
                    c.type
                    in (
                        {"Charge", "Borrow", "Payment", "Valuation"}
                        if item.is_liability
                        else {"Repayment", "Valuation"}
                    ),
                    "Invalid balance change.",
                )
            e = dict(
                type=c.type,
                amount=float(c.amount),
                date=str(day),
                note=c.note,
                key="m" + uuid4().hex,
            )
            if c.statement:
                check(
                    item.category == K.CREDIT_CARD and c.type == "Payment", "Choose a card payment."
                )
                e["statement"] = c.statement
            if c.other and c.type in ("Payment", "Repayment"):
                side = record(
                    db,
                    cash_item(by_key[c.other]),
                    T.WITHDRAW if c.type == "Payment" else T.DEPOSIT,
                    c.amount,
                    1,
                    day,
                )
                e.update(cashTx=side.id, funding=fund)
                state["tx" + str(side.id)] = {"hidden": e["key"]}
            revalue(item, [*(item.attributes or {}).get("lumen_events", []), e])
            tx = None
        if tx is not None:
            info = {"note": c.note}
            if c.parts:
                info["parts"] = c.parts
            if c.type in EARNED:
                info["source"] = (c.source or "").strip()
            if c.type in INFLOWS:
                info["type"] = c.type
            state["tx" + str(tx.id)] = info
        state[key] = {**meta, "checked": str(today())}
    if c.op in ("delete", "classify", "transaction"):
        buckets.validate_accounts(
            db, state, by_key, {key, c.other} if c.op == "transaction" else by_key
        )
    save_settings(db, row, state)
    return key


@router.post("/constellations")
def update_map(c: constellations.MapCommand, db: Session = Depends(get_db)):
    from sqlalchemy.exc import IntegrityError

    try:
        if not db.get(User, USER):
            db.add(User(id=USER))
            db.flush()
        _, state = settings(db)
        _, accounts = groups(db)
        revision = constellations.save(db, USER, c, accounts, state)
        db.commit()
        return {"revision": revision}
    except (IntegrityError, StaleDataError) as exc:
        db.rollback()
        raise HTTPException(409, "Map changed. Reload and retry.") from exc
    except Exception:
        db.rollback()
        raise
