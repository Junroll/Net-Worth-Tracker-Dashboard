"""Create, edit and remove account groups without committing the caller’s transaction."""

from app.local import CURRENT_USER_ID, require
from app.models.account import Account, investment_type
from app.models.goal import Goal
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.models.scheduled_task import ScheduledTask
from app.models.transaction import TradeType, Transaction
from app.schemas.dashboard import Command
from app.services.books import today
from app.services.holdings import add_trade, holding
from app.services.portfolio import CASH
from app.services.transactions import parse_day, record

INVESTMENT_TYPES = {"Brokerage", "Retirement", "Education", "Crypto", "Other investment"}
CATEGORIES = {
    "Checking": Kind.CASH_CHECKING,
    "Savings": Kind.CASH_SAVINGS,
    "Physical cash": Kind.CASH_CHECKING,
    "Other cash": Kind.CASH_CHECKING,
    "Loan": Kind.CUSTOM_LIABILITY,
    "Other liability": Kind.CUSTOM_LIABILITY,
    "Credit card": Kind.CREDIT_CARD,
    "Property": Kind.REAL_ESTATE,
    "Vehicle": Kind.VEHICLE,
    "Money owed to me": Kind.CUSTOM_ASSET,
    "Other asset": Kind.CUSTOM_ASSET,
}


def erase_account(db, state, key, items, parent):
    """Validate all dependencies before removing any part of a user-scoped group."""
    ids = {item.id for item in items}
    if ids:
        require(
            not db.query(Goal.id).filter(Goal.linked_item_id.in_(ids)).first(),
            "This account has linked goals. Archive it to keep its history.",
        )
        require(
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
        require(not external, "This account has linked transfers or trades. Consider archiving it.")
        tags = ["tx" + str(tx_id) for (tx_id,) in txs.with_entities(Transaction.id)]
        require(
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
        db.query(LedgerItem).filter(
            LedgerItem.user_id == CURRENT_USER_ID, LedgerItem.id.in_(ids)
        ).delete(synchronize_session=False)
    if parent is not None:
        db.delete(parent)
    state.pop(key, None)


def save_account(db, command: Command, background_tasks, state, parents, items):
    bank = " ".join(command.bank.split())
    if bank:
        for existing in parents.values():
            name = " ".join((existing.bank or "").split())
            if name.casefold() == bank.casefold() and existing is not parents.get(command.key):
                bank = name
                break
    key = command.key
    meta = dict(state.get(key, {}))
    if command.op == "create":
        account_type = investment_type(command.type)
        day = parse_day(command.day)
        require(
            account_type in INVESTMENT_TYPES or account_type in CATEGORIES, "Unknown account type."
        )
        require(
            not command.stocks or account_type in INVESTMENT_TYPES, "Choose an investment account."
        )
        parent = Account(
            user_id=CURRENT_USER_ID,
            name=command.name,
            portfolio=account_type in INVESTMENT_TYPES,
            account_type=account_type,
        )
        db.add(parent)
        db.flush()
        key = f"a{parent.id}"
        kind = Kind.CASH_CHECKING if parent.portfolio else CATEGORIES[account_type]
        item = holding(
            db,
            items,
            parent.id,
            command.name,
            kind,
            day,
            institution=bank,
            currency=command.currency,
            apy=command.apy or 0,
        )
        if account_type not in INVESTMENT_TYPES:
            key = f"i{item.id}"
        if kind in CASH:
            if command.amount:
                record(db, item, TradeType.DEPOSIT, command.amount, 1, day, opening=True)
        else:
            item.value = float(command.amount)
        for symbol, (units, price) in command.stocks.items():
            add_trade(
                db,
                items,
                key,
                background_tasks,
                account_type=account_type,
                symbol=symbol,
                units=units,
                price=price,
                day=day,
            )
        require(not parent.portfolio or command.currency == "USD", "Market accounts use USD.")
        meta = {"start": str(day), "checked": str(today())}
        if account_type in ("Checking", "Savings") and command.apy is not None:
            meta["apyHistory"] = {str(day): command.apy}
    else:
        parent = parents[key]
        parent.name = command.name
        if not parent.portfolio:
            items[0].name = command.name
        if command.apy is not None:
            require(
                not parent.portfolio and len(items) == 1 and items[0].category in CASH,
                "Choose a bank account.",
            )
            item = items[0]
            attrs = item.attributes or {}
            if command.apyEffective is not None or command.apy != attrs.get("apy"):
                effective = command.apyEffective or today()
                opened = meta.get("start") or attrs.get("date_purchased")
                require(
                    effective <= today() and (not opened or str(effective) >= str(opened)[:10]),
                    "Choose an effective date between account opening and today.",
                )
                rates = dict(meta.get("apyHistory", {}))
                if not rates and attrs.get("apy") is not None:
                    meta["undatedApy"] = attrs["apy"]
                rates[str(effective)] = command.apy
                meta["apyHistory"] = rates
                item.attributes = {**attrs, "apy": rates[max(rates)]}
    parent.bank = bank
    meta.update(
        customLabel=command.customLabel,
        include=command.include,
        visible=command.visible,
        remind=command.remind,
        closed=(meta.get("closed") or str(today())) if command.closed else None,
    )
    state[key] = meta
    return key
