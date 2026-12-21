"""Yahoo labels bars by their opening time. Only close a bucket at its boundary."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, exists
from sqlalchemy.orm import aliased

from app.models.ledger import LedgerItemType as Kind
from app.services.books import EASTERN
from app.services.intraday import market_close
from app.services.market_provider import Quote
from app.services.portfolio import MARKETS


def hour_bounds(kind, stamp):
    local = stamp.astimezone(UTC if kind == Kind.CRYPTO else EASTERN)
    if kind == Kind.CRYPTO:
        start = local.replace(minute=0, second=0, microsecond=0)
        return start, start + timedelta(hours=1)
    shifted = local - timedelta(minutes=30)
    start = shifted.replace(minute=30, second=0, microsecond=0)
    return start, min(
        start + timedelta(hours=1),
        datetime.combine(local.date(), market_close(local.date()), EASTERN),
    )


def hourly(kind, quotes, now):
    openings = {(q.ticker, q.timestamp): q.opening for q in quotes if q.opening is not None}
    for q in quotes:
        start, end = hour_bounds(kind, q.timestamp)
        if q.timestamp + timedelta(minutes=5) == end and end <= now:
            yield Quote(
                q.ticker,
                start,
                q.trading_date,
                q.close,
                "1h",
                q.provider,
                q.adjustment,
                q.currency,
                openings.get((q.ticker, start)),
            )


def prune(db, now):
    for model in MARKETS.values():
        # A failed provider backfill must never destroy the day's only evidence.
        daily = aliased(model)
        covered = exists().where(
            daily.ticker == model.ticker,
            daily.interval == "1d",
            daily.trading_date == model.trading_date,
            daily.provider == model.provider,
            daily.currency == model.currency,
            daily.adjustment == model.adjustment,
        )
        for interval, days in (("1m", 5), ("5m", 5), ("1h", 30)):
            db.execute(
                delete(model).where(
                    model.interval == interval,
                    covered,
                    model.date < (now - timedelta(days=days)).replace(tzinfo=None),
                )
            )
