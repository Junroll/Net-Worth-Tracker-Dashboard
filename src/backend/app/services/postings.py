"""Validate dashboard transactions and coordinate their cash, holding and manual legs."""

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy.orm import joinedload

from app.local import CURRENT_USER_ID, require
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.models.transaction import TradeType, Transaction
from app.schemas.dashboard import Command
from app.services import buckets
from app.services.balance_events import record_event, revalue
from app.services.books import balance, decimal, today, trade_amount
from app.services.dashboard import can_classify
from app.services.holdings import add_trade, cash_item, holding
from app.services.portfolio import CASH, native_currency
from app.services.transactions import parse_day, record, remove

REQUIRED_SOURCE = {"Paycheck", "Freelance / Contract", "Business income", "Rental income"}
EARNED = REQUIRED_SOURCE | {"Gift", "Other income"}
INFLOWS = EARNED | {"Deposit", "Interest", "Dividend"}


def visible_transaction(db, state, key):
    require(key.startswith("t") and key[1:].isdigit(), "Invalid transaction.")
    tx = (
        db.query(Transaction)
        .join(LedgerItem)
        .filter(LedgerItem.user_id == CURRENT_USER_ID, Transaction.id == int(key[1:]))
        .first()
    )
    require(
        tx is not None and not state.get("tx" + str(tx.id), {}).get("hidden"),
        "Transaction unavailable.",
    )
    return tx


def erase(db, state, by_key, key):
    if key.startswith("t") and key[1:].isdigit():
        tx = visible_transaction(db, state, key)
        for tx_id in remove(db, tx):
            state.pop(f"tx{tx_id}", None)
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
                            LedgerItem.user_id == CURRENT_USER_ID,
                            Transaction.id == e["cashTx"],
                            Transaction.ledger_item_id == e["funding"],
                        )
                        .first()
                    )
                    require(
                        tx and state.get("tx" + str(tx.id), {}).get("hidden") == key,
                        "Linked transaction unavailable.",
                    )
                    state.pop("tx" + str(tx.id))
                    remove(db, tx)
                require(
                    not any(x.get("statement") == key for x in events),
                    "Unlink its payments before deleting this statement.",
                )
                events.remove(e)
                revalue(item, events)
                return
    raise HTTPException(404, "Transaction unavailable.")


def source_groups(state):
    groups = {}
    for tag, info in state.items():
        if not (tag.startswith("tx") and tag[2:].isdigit() and isinstance(info, dict)):
            continue
        if info.get("hidden") or info.get("type") not in EARNED:
            continue
        name = " ".join((info.get("source") or "").split())
        if name:
            groups.setdefault(name.lower(), (name, []))[1].append(tag)
    return groups


def income_source(groups, kind, source):
    name = " ".join((source or "").split())
    require(name or kind not in REQUIRED_SOURCE, "Enter an income source.")
    return groups.get(name.lower(), (name, []))[0]


def rename_source(state, command: Command, schedules=()):
    groups = source_groups(state)
    for row in schedules:
        groups.setdefault(row.title.lower(), (row.title, []))
    old = " ".join(command.from_source.split()).lower()
    name = " ".join(command.to.split())
    new = name.lower()
    require(old in groups and name, "Check the source names.")
    if command.merge:
        require(new in groups and new != old, "Choose another existing source.")
        name = groups[new][0]
    else:
        require(new == old or new not in groups, "Name already exists. Use Merge instead.")
    for row in schedules:
        if row.title.lower() == old:
            row.title = name
    for tag in groups[old][1]:
        state[tag] = {**state[tag], "source": name}


def selected_transactions(db, keys):
    require(
        all(
            k.startswith("t") and k[1:].isascii() and k[1:].isdigit() and len(k) <= 19 for k in keys
        ),
        "Invalid transaction.",
    )
    # Load the batch in one query. Reject stale, duplicate or ineligible entries together.
    entries = (
        db.query(Transaction)
        .join(LedgerItem)
        .options(joinedload(Transaction.ledger_item))
        .filter(
            LedgerItem.user_id == CURRENT_USER_ID, Transaction.id.in_([int(k[1:]) for k in keys])
        )
        .all()
    )
    require(len(entries) == len(keys), "Selection changed. Refresh and try again.")
    return entries


def classify(db, state, command: Command):
    key = command.key
    keys = command.keys or [key]
    require(
        command.type in INFLOWS and not (key and command.keys), "Check the classification request."
    )
    entries = selected_transactions(db, keys)
    groups = source_groups(state) if command.type in EARNED else {}
    for tx in entries:
        tag = "tx" + str(tx.id)
        info = dict(state.get(tag, {}))
        require(
            not info.get("hidden") and can_classify(tx, tx.ledger_item),
            "Only standalone deposits can be reclassified.",
        )
        if command.type in ("Interest", "Dividend"):
            info.pop("parts", None)
        info["type"] = command.type
        if command.type not in EARNED:
            info.pop("source", None)
            info.pop("orbitId", None)
        else:
            source = info.get("source") if command.source is None else command.source
            info["source"] = income_source(groups, command.type, source)
        state[tag] = info


def record_cash(db, command: Command, items, state, by_key, day):
    item = cash_item(items)
    require(
        command.type in INFLOWS | {"Transfer", "Withdraw", "Valuation"},
        "Choose a cash transaction.",
    )
    amount = command.amount
    if command.type == "Valuation":
        rows = db.query(Transaction).filter_by(ledger_item_id=item.id).all()
        amount -= balance(rows, through=day) if rows else decimal(item.value)
        require(amount, "Balance already matches. Use Confirm balance.")
    tx = record(
        db,
        item,
        TradeType.WITHDRAW
        if command.type in ("Transfer", "Withdraw") or amount < 0
        else TradeType.DEPOSIT,
        abs(amount),
        1,
        day,
    )
    if command.type == "Transfer":
        require(command.other, "Select a destination.")
        dest = cash_item(by_key[command.other])
        paired = record(db, dest, TradeType.DEPOSIT, command.received or amount, 1, day)
        paired.link_id = tx.link_id = uuid4().hex
        if command.otherParts:
            state[f"tx{paired.id}"] = {"parts": command.otherParts}
    return tx


def post(db, command: Command, background_tasks, state, parents, by_key):
    key = command.key
    items = by_key[key]
    meta = state.get(key, {})
    day = parse_day(command.day)
    require(
        not meta.get("closed") and str(day) >= meta.get("start", ""),
        "Check the account opening or closing date.",
    )
    require(command.amount > 0 or command.type == "Valuation", "Enter a positive amount.")
    if (
        parents[key].portfolio
        and not any(i.category in CASH for i in items)
        and (command.internal or command.type in INFLOWS | {"Withdraw"})
    ):
        holding(db, items, parents[key].id, parents[key].name, Kind.CASH_CHECKING, day)
    source = native_currency(items[0]) if items else "USD"
    destination = by_key.get(command.other)
    cross = destination and source != native_currency(destination[0])
    if cross:
        require(command.type == "Transfer" and command.received, "Enter the amount received.")
    else:
        require(command.received is None, "Only currency transfers take a received amount.")
    fund = None
    if command.internal:
        fund = cash_item(items).id
    if command.other:
        require(
            command.other != key
            and command.other in by_key
            and not state.get(command.other, {}).get("closed"),
            "Choose another active account.",
        )
        fund = cash_item(by_key[command.other]).id
    if command.parts:
        require(
            not parents[key].portfolio
            and command.type in EARNED | {"Deposit", "Transfer", "Withdraw"},
            "Invalid bucket allocation.",
        )
        buckets.validate_parts(
            meta,
            command.parts,
            -command.amount if command.type in ("Transfer", "Withdraw") else command.amount,
            day,
        )
    if command.otherParts:
        require(
            command.type == "Transfer"
            and command.other
            and command.other in parents
            and not parents[command.other].portfolio,
            "Choose a receiving cash account.",
        )
        buckets.validate_parts(
            state.get(command.other, {}),
            command.otherParts,
            command.received or command.amount,
            day,
        )
    if command.type in ("Buy", "Sell"):
        require(
            trade_amount(command.units, command.price) == command.amount,
            "Units and price do not match the total.",
        )
        account_type = parents[key].account_type or (
            "Crypto" if any(i.category == Kind.CRYPTO for i in items) else "Brokerage"
        )
        tx = add_trade(
            db,
            items,
            key,
            background_tasks,
            account_type=account_type,
            symbol=command.symbol,
            units=command.units,
            price=command.price,
            day=day,
            funding_id=fund,
            sell=command.type == "Sell",
        )
    elif any(i.category in CASH for i in items):
        tx = record_cash(db, command, items, state, by_key, day)
    else:
        record_event(db, command, items, state, by_key, day, fund)
        tx = None
    if tx is not None:
        info = {"note": command.note}
        if command.parts:
            info["parts"] = command.parts
        if command.type in EARNED:
            info["source"] = income_source(source_groups(state), command.type, command.source)
        if command.type in INFLOWS:
            info["type"] = command.type
        state["tx" + str(tx.id)] = info
    state[key] = {**meta, "checked": str(today())}
