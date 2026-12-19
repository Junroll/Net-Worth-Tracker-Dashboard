"""Shared opening positions, funding selection and trades for grouped accounts."""

from app.local import CURRENT_USER_ID, require
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.models.transaction import TradeType
from app.services import market_data
from app.services.dashboard import SYMBOL
from app.services.portfolio import CASH, MARKETS
from app.services.transactions import record


def holding(db, items, key, name, kind, day, **attrs):
    if key.startswith("a"):
        attrs["account_id"] = int(key[1:])
    item = LedgerItem(
        user_id=CURRENT_USER_ID,
        category=kind,
        name=name,
        value=0,
        current_price=attrs.get("purchase_price", 1),
        is_liability=int(kind in {Kind.CREDIT_CARD, Kind.CUSTOM_LIABILITY}),
        attributes=dict(type=kind.value, date_purchased=str(day), **attrs),
    )
    db.add(item)
    db.flush()
    items.append(item)
    return item


def cash_item(items):
    rows = [x for x in items if x.category in CASH]
    require(len(rows) == 1, "Select an account with one cash balance.")
    return rows[0]


def add_trade(
    db,
    items,
    key,
    background_tasks,
    *,
    account_type,
    symbol,
    units,
    price,
    day,
    funding_id=None,
    sell=False,
):
    require(
        SYMBOL.fullmatch(symbol) and 0 < units <= 10**12 and 0 < price <= 10**12,
        "Check the ticker, units and price.",
    )
    matches = [
        x
        for x in items
        if x.category in MARKETS and (x.attributes or {}).get("ticker", "").upper() == symbol
    ]
    require(
        len(matches) <= 1, "Multiple ledger entries share this ticker. Resolve them before trading."
    )
    if matches:
        item = matches[0]
    else:
        require(
            not sell and key.startswith("a"),
            "Choose a grouped investment account for a new holding.",
        )
        kind = Kind.CRYPTO if account_type == "Crypto" else Kind.EQUITY
        item = holding(
            db,
            items,
            key,
            symbol,
            kind,
            day,
            ticker=symbol,
            holdings=0,
            purchase_price=float(price),
        )
        background_tasks.add_task(market_data.backfill_symbol, kind, symbol)
    return record(
        db, item, TradeType.SELL if sell else TradeType.BUY, units, price, day, funding_id
    )
