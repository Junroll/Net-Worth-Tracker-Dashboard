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
    bounds = [model.date <= now, (model.interval == "5m") | (model.interval.is_(None))]
    if crypto:
        bounds.append(model.date >= start)
    else:
        # Daily baseline entries are outside the possible UTC trading hours.
        bounds.append(func.strftime("%H:%M", model.date).between("13:30", "21:00"))
    quotes = (
        db.query(model.ticker, model.date, model.close_price, model.interval)
        .filter(model.ticker.in_(symbols), *bounds)
        .order_by(model.date.desc(), model.id.desc())
        .yield_per(512)
    )
    session = None
    prices = {}
    for ticker, stamp, price, interval in quotes:
        dt = stamp.replace(tzinfo=UTC)
        if crypto:
            # Legacy daily crypto closes share the 00:00 UTC slot with intraday bars.
            if interval is None and dt.time() == time.min:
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


def weekly(db, kind, symbols, now):
    from app.services.intervals import hour_bounds

    model = MARKETS[kind]
    if kind == Kind.EQUITY:
        return equity_week(db, model, symbols, now)
    start = now - timedelta(days=7)
    rows = (
        db.query(model.ticker, model.date, model.close_price)
        .filter(
            model.ticker.in_(symbols),
            model.interval == "1h",
            model.date >= start - timedelta(hours=1),
            model.date <= now,
        )
        .order_by(model.date, model.id)
    )
    prices = {}
    for ticker, stamp, price in rows:
        end = hour_bounds(kind, stamp.replace(tzinfo=UTC))[1]
        if start <= end <= now:
            prices.setdefault(ticker, []).append([millis(end), price])
    return dict(start=millis(start), end=millis(now), prices=prices)


def equity_week(db, model, symbols, now):
    """Last seven New York dates. Use session opens, completed closes and today's live bar."""
    from app.services.intervals import hour_bounds

    local_now = now.astimezone(EASTERN)
    start = datetime.combine(local_now.date() - timedelta(days=6), time(9, 30), EASTERN)
    rows = (
        db.query(model.ticker, model.date, model.interval, model.open_price, model.close_price)
        .filter(
            model.ticker.in_(symbols),
            model.interval.in_(("1h", "5m")),
            model.date >= start.astimezone(UTC),
            model.date <= now,
        )
        .order_by(model.date, model.id)
    )
    series = {}
    latest = {}
    for ticker, stamp, interval, opening, price in rows:
        local = stamp.replace(tzinfo=UTC).astimezone(EASTERN)
        close = market_close(local.date())
        if local.weekday() >= 5 or not time(9, 30) <= local.time() < close:
            continue
        points = series.setdefault(ticker, {})
        if local.time() == time(9, 30) and opening is not None and opening > 0:
            points[millis(local)] = opening
        if interval == "1h":
            end = hour_bounds(Kind.EQUITY, local)[1]
            if end <= local_now:
                points[millis(end)] = price
        elif local.date() == local_now.date():
            end = min(local + timedelta(minutes=5), local_now)
            if end > local:
                latest[ticker] = (millis(end), price)
    for ticker, (ts, price) in latest.items():
        if ts > max(series[ticker], default=0):
            series[ticker][ts] = price
    prices = {s: sorted(points.items()) for s, points in series.items() if points}
    return dict(start=millis(start), end=millis(now), prices=prices)
