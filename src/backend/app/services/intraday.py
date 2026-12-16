"""Short quote windows for the two investment charts. Stored timestamps are UTC."""

from datetime import UTC, datetime, time, timedelta

from sqlalchemy import func

from app.models.ledger import LedgerItemType as Kind
from app.services.books import EASTERN
from app.services.portfolio import MARKETS


def market_close(day):
    # NYSE scheduled half days. Full closures have no regular-session ticks.
    if (day.month == 11 and day.weekday() == 4 and 23 <= day.day <= 29) or (
        (day.month, day.day) in ((7, 3), (12, 24)) and day.weekday() < 5
    ):
        return time(13)
    return time(16)


def millis(dt):
    return int(dt.timestamp() * 1000)


def intraday(db, kind, symbols, now):
    crypto = kind == Kind.CRYPTO
    model = MARKETS[kind]
    start, end = now - timedelta(hours=24), now
    # Find the latest observed session, including before the bell and over weekends.
    bounds = [model.date <= now]
    if crypto:
        bounds.append(model.date >= start)
    else:
        # Daily baseline entries are outside the possible UTC trading hours.
        bounds.append(func.strftime("%H:%M", model.date).between("13:30", "21:00"))
    quotes = (
        db.query(model.ticker, model.date, model.close_price)
        .filter(model.ticker.in_(symbols), *bounds)
        .order_by(model.date.desc(), model.id.desc())
        .yield_per(512)
    )
    session = None
    prices = {}
    for ticker, stamp, price in quotes:
        dt = stamp.replace(tzinfo=UTC)
        if crypto:
            # Legacy daily crypto closes share the 00:00 UTC slot with intraday bars.
            if dt.time() == time.min:
                continue
        else:
            local = dt.astimezone(EASTERN)
            day = local.date()
            if session and day != session:
                break
            if local.weekday() >= 5 or not time(9, 30) <= local.time() <= market_close(day):
                continue
            if not session:
                session = day
                start = datetime.combine(day, time(9, 30), EASTERN)
                end = datetime.combine(day, market_close(day), EASTERN)
        points = prices.setdefault(ticker, [])
        ts = millis(dt)
        if not points or points[-1][0] != ts:
            points.append([ts, price])
    if not crypto and not session:
        return None
    for points in prices.values():
        points.reverse()
    return dict(start=millis(start), end=millis(end), prices=prices)
