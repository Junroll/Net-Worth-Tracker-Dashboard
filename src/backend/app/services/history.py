"""Shared price series, average cost reporting and dated portfolio reconstruction."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func

from app.models.equity import EquityHistory
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.services.books import EASTERN, ZERO, decimal, history_for, money, replay, signed, today
from app.services.intraday import intraday, weekly
from app.services.portfolio import CASH, MARKETS, latest_prices, positions

DAYS = {"1D": 1, "1W": 7, "1M": 30, "6M": 180, "1Y": 365, "5Y": 1825, "15Y": 5475}


def first_day(period):
    end = today()
    return (
        end.replace(month=1, day=1)
        if period == "YTD"
        else end - timedelta(days=DAYS.get(period, 30))
    )


def eastern(dt):
    return dt.replace(tzinfo=timezone.utc).astimezone(EASTERN)


def quotes(db, model, symbols, period):
    if not symbols:
        return {}
    now = datetime.now(EASTERN)
    start = datetime.combine(first_day(period), time.min, EASTERN)
    end = now
    if period in ("1D", "1W"):
        kind = Kind.EQUITY if model is EquityHistory else Kind.CRYPTO
        window = (intraday if period == "1D" else weekly)(
            db, kind, symbols, now.astimezone(timezone.utc)
        )
        if not window:
            return {}
        return {
            symbol: [
                {"date": datetime.fromtimestamp(ms / 1000, EASTERN).isoformat(), "close": price}
                for ms, price in points
            ]
            for symbol, points in window["prices"].items()
        }
    rows = (
        db.query(model.ticker, model.date, model.close_price)
        .filter(
            model.ticker.in_(symbols),
            (model.interval == "1d") | model.interval.is_(None),
            model.date >= start.astimezone(timezone.utc),
            model.date <= end.astimezone(timezone.utc),
        )
        .order_by(model.date, model.id)
    )
    interval = {"5Y": "%G%V", "15Y": "%Y%m"}.get(period, "%Y%m%d")
    buckets = defaultdict(dict)
    for ticker, stamp, price in rows:
        local = eastern(stamp)
        buckets[ticker][local.strftime(interval)] = {"date": local.isoformat(), "close": price}
    return {ticker: list(group.values()) for ticker, group in buckets.items()}


def investments(db, user, kind, period):
    items = db.query(LedgerItem).filter_by(user_id=user, category=kind).all()
    histories = history_for(db, [i.id for i in items])
    symbols = {(i.attributes or {}).get("ticker") for i in items} - {None}
    model = MARKETS[kind]
    series = quotes(db, model, symbols, period)
    holdings = []
    for pos in positions(db, items, histories):
        item = pos.item
        attrs = item.attributes or {}
        ticker = attrs.get("ticker")
        txs = histories[item.id]
        book = replay(txs)
        if not txs:
            book.units = decimal(pos.quantity or 0)
            book.basis = book.units * decimal(attrs.get("purchase_price") or 0)
            book.net_invested = book.basis
        unrealized = money(decimal(pos.value) - book.basis)
        holdings.append(
            dict(
                id=item.id,
                name=item.name,
                ticker=ticker,
                account_id=item.account_id if item.account.portfolio else None,
                quantity=float(book.units),
                purchase_price=float(book.average),
                current_price=pos.price or 0,
                cost_basis=float(money(book.basis)),
                realized_pnl=float(money(book.realized)),
                net_invested=float(money(book.net_invested)),
                unrealized_pnl=float(unrealized),
                pnl=float(unrealized),
                pnl_pct=float(money(100 * unrealized / book.basis)) if book.basis else 0,
                value=pos.value,
                needs_review=book.shortfall,
                date_purchased=txs[0].date.isoformat() if txs else attrs.get("date_purchased"),
                history=series.get(ticker, []),
            )
        )
    last = db.query(func.max(model.date)).filter(model.ticker.in_(symbols)).scalar()

    def total(field):
        return float(money(sum(decimal(h[field]) for h in holdings)))

    return {
        "holdings": holdings,
        "summary": dict(
            total_value=total("value"),
            total_pnl=total("pnl"),
            realized_pnl=total("realized_pnl"),
            cost_basis=total("cost_basis"),
            net_invested=total("net_invested"),
            total_holdings=len(holdings),
            last_updated=last.isoformat() + "Z" if last else None,
        ),
    }


def daily(db, user, period, kinds=None):
    """Replay each transaction once. Apply the day's closing quotes after all movements."""
    items = db.query(LedgerItem).filter_by(user_id=user).all()
    if kinds:
        items = [item for item in items if item.category in kinds]
    if not items:
        return {"history": []}
    start, end = first_day(period), today()
    histories = history_for(db, [item.id for item in items])
    quantities = defaultdict(Decimal)
    movements = defaultdict(list)
    prices = {}
    updates = defaultdict(dict)
    for kind, model in MARKETS.items():
        symbols = {(i.attributes or {}).get("ticker") for i in items if i.category == kind} - {None}
        if not symbols:
            continue
        cutoff = datetime.combine(start, time.min, EASTERN).astimezone(timezone.utc)
        for symbol, price in latest_prices(db, model, symbols, before=cutoff).items():
            prices[kind, symbol] = decimal(price)
        rows = (
            db.query(model.ticker, model.date, model.close_price)
            .filter(model.ticker.in_(symbols), model.date >= cutoff)
            .order_by(model.date, model.id)
        )
        for symbol, stamp, price in rows:
            updates[eastern(stamp).date()][kind, symbol] = decimal(price)
    for item in items:
        attrs = item.attributes or {}
        txs = histories[item.id]
        if txs and (item.category in CASH or item.category in MARKETS):
            for tx in txs:
                movements[max(start, tx.date)].append((item.id, signed(tx), decimal(tx.price)))
        else:
            # A snapshot is only evidence from its recorded acquisition/creation day.
            acquired = attrs.get("date_purchased")
            day = date.fromisoformat(acquired[:10]) if acquired else eastern(item.created_at).date()
            qty = attrs.get("holdings", 0) if item.category in MARKETS else item.value
            price = item.current_price
            if price in (None, 1.0):
                price = attrs.get("purchase_price", 1)
            movements[max(start, day)].append((item.id, decimal(qty), decimal(price)))
    fallback = {}
    result = []
    for day in sorted({start, end, *updates, *movements}):
        if day > end:
            continue
        for key, qty, execution in movements[day]:
            quantities[key] += qty
            fallback[key] = execution
        prices.update(updates[day])
        assets = liabilities = ZERO
        for item in items:
            value = quantities[item.id]
            if item.category in MARKETS:
                symbol = (item.category, (item.attributes or {}).get("ticker"))
                value *= prices.get(symbol, fallback.get(item.id, ZERO))
            if item.is_liability:
                liabilities += money(value)
            else:
                assets += money(value)
        result.append(
            dict(
                date=day.isoformat(),
                assets=float(assets),
                liabilities=float(liabilities),
                close=float(assets - liabilities),
            )
        )
    return {"history": result}


def market_totals(db, user, period, kind):
    if period not in ("1D", "1W"):
        return daily(db, user, period, {kind})
    items = db.query(LedgerItem).filter_by(user_id=user, category=kind).all()
    txs = history_for(db, [item.id for item in items])
    symbols = {(item.attributes or {}).get("ticker") for item in items} - {None}
    series = quotes(db, MARKETS[kind], symbols, period)
    points = defaultdict(dict)
    for symbol, rows in series.items():
        for row in rows:
            points[datetime.fromisoformat(row["date"])][symbol] = decimal(row["close"])
    if not points:
        return {"history": []}
    prices = {
        key: decimal(value)
        for key, value in latest_prices(
            db, MARKETS[kind], symbols, before=min(points).astimezone(timezone.utc)
        ).items()
    }
    offsets = defaultdict(int)
    units = defaultdict(Decimal)
    history = []
    for stamp in sorted(points):
        prices.update(points[stamp])
        total = ZERO
        for item in items:
            attrs = item.attributes or {}
            trades = txs[item.id]
            # No invented execution time. Use the day's position throughout the day.
            while offsets[item.id] < len(trades) and trades[offsets[item.id]].date <= stamp.date():
                units[item.id] += signed(trades[offsets[item.id]])
                offsets[item.id] += 1
            if not trades and (attrs.get("date_purchased") or "") <= stamp.date().isoformat():
                units[item.id] = decimal(attrs.get("holdings", 0))
            if not units[item.id]:
                continue
            price = prices.get(attrs.get("ticker"))
            if price is None:
                price = decimal(
                    trades[offsets[item.id] - 1].price
                    if trades
                    else attrs.get("purchase_price") or 0
                )
            total += money(units[item.id] * price)
        history.append({"date": stamp.isoformat(), "close": float(total)})
    return {"history": history}
