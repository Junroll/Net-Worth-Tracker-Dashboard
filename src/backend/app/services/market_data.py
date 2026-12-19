"""Local historical cache and scheduler for equities and crypto."""

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.dialects.sqlite import insert

from app.database import SessionLocal
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.services.books import EASTERN
from app.services.market_provider import MarketProvider, Quote, YahooLocal
from app.services.portfolio import MARKETS, reconcile

local_provider = YahooLocal()
log = logging.getLogger(__name__)


def store_quotes(db, kind, quotes: list[Quote]):
    """A corrected bar replaces its own interval only. Callers control the transaction."""
    if not quotes:
        return
    model = MARKETS[kind]
    stmt = insert(model)
    stmt = stmt.on_conflict_do_update(
        index_elements=["ticker", "date", "interval", "provider", "adjustment", "currency"],
        set_={"close_price": stmt.excluded.close_price, "trading_date": stmt.excluded.trading_date},
    )
    db.execute(
        stmt,
        [
            dict(
                ticker=q.ticker,
                date=q.timestamp.astimezone(UTC).replace(tzinfo=None),
                trading_date=q.trading_date,
                close_price=q.close,
                interval=q.interval,
                provider=q.provider,
                adjustment=q.adjustment,
                currency=q.currency,
            )
            for q in quotes
        ],
    )


def refresh_quotes(db, kind, symbols, *, heartbeat=False, provider: MarketProvider | None = None):
    if provider is None:
        provider = local_provider
    symbols = sorted(set(symbols))
    if not symbols:
        return
    model = MARKETS[kind]

    def fetch(batch, interval, **window):
        try:
            quotes = provider.history(kind, batch, interval, **window)
        except Exception:
            log.exception("Market provider unavailable for %s %s", kind, interval)
            return
        store_quotes(db, kind, quotes)
        db.commit()

    if heartbeat:
        fetch(symbols, "1m")
        return

    # Query before inserting intraday rows. A heartbeat must never hide a missing daily bar.
    last = dict(
        db.query(model.ticker, func.max(model.trading_date))
        .filter(model.ticker.in_(symbols), model.interval == "1d")
        .group_by(model.ticker)
        .all()
    )
    today = datetime.now(EASTERN).date()
    baseline = today - timedelta(days=365 * 15)
    fetch(symbols, "5m")
    for batch, start in (
        ([s for s in symbols if s not in last], baseline),
        ([s for s in symbols if s in last], max(baseline, min(last.values(), default=today))),
    ):
        if batch:
            fetch(batch, "1d", start=start, end=today + timedelta(days=1))


def backfill_symbol(kind: Kind, ticker: str):
    """Background tasks must not reuse the request's database session."""
    with SessionLocal() as db:
        refresh_quotes(db, kind, [ticker.upper()])


def run_refresh(kind, heartbeat):
    now = datetime.now(EASTERN)
    if heartbeat and kind == Kind.EQUITY:
        if now.weekday() >= 5 or not 570 <= now.hour * 60 + now.minute < 965:
            return
    with SessionLocal() as db:
        items = db.query(LedgerItem).filter_by(category=kind).all()
        symbols = [(item.attributes or {}).get("ticker") for item in items]
        if any(symbols):
            refresh_quotes(db, kind, [s for s in symbols if s], heartbeat=heartbeat)
            reconcile(db, items)
            db.commit()


def refresh_markets(*, heartbeat: bool):
    for kind in MARKETS:
        run_refresh(kind, heartbeat)
