"""Local historical cache and scheduler for equities and crypto."""

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.dialects.sqlite import insert

from app.database import SessionLocal
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.models.market import MarketRefresh
from app.services.books import EASTERN
from app.services.intervals import hour_bounds, hourly
from app.services.maintenance import coordinated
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
    changes = {"close_price": stmt.excluded.close_price, "trading_date": stmt.excluded.trading_date}
    changed = model.close_price != stmt.excluded.close_price
    if kind == Kind.EQUITY:
        # Locally aggregated bars may carry only a close. Preserve the provider's open.
        changes["open_price"] = func.coalesce(stmt.excluded.open_price, model.open_price)
        changed |= model.open_price.is_distinct_from(changes["open_price"])
    stmt = stmt.on_conflict_do_update(
        index_elements=["ticker", "date", "interval", "provider", "adjustment", "currency"],
        where=changed,
        set_=changes,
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
                **({"open_price": q.opening} if kind == Kind.EQUITY else {}),
            )
            for q in quotes
        ],
    )


def record_refresh(db, kind, quotes, received):
    symbols = {q.ticker for q in quotes if q.interval == "5m"}
    if not symbols:
        return
    stmt = insert(MarketRefresh)
    micros = int(received.timestamp() * 1_000_000)
    db.execute(
        stmt.on_conflict_do_update(
            index_elements=["kind", "ticker"],
            set_={"received_us": stmt.excluded.received_us},
            where=stmt.excluded.received_us > MarketRefresh.received_us,
        ),
        [dict(kind=kind.value, ticker=s, received_us=micros) for s in symbols],
    )


def refresh_quotes(
    db, kind, symbols, *, heartbeat=False, provider: MarketProvider | None = None, repair=None
):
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
        now = datetime.now(UTC)
        if interval == "1h":
            quotes = [q for q in quotes if hour_bounds(kind, q.timestamp)[1] <= now]
        store_quotes(db, kind, quotes)
        if interval == "5m":
            store_quotes(db, kind, list(hourly(kind, quotes, now)))
            record_refresh(db, kind, [q for q in quotes if q.ticker in batch], now)
        db.commit()

    if heartbeat:
        fetch(symbols, "5m")
        return

    # Query before inserting intraday rows. A heartbeat must never hide a missing daily bar.
    last = dict(
        db.query(model.ticker, func.max(model.trading_date))
        .filter(model.ticker.in_(symbols), model.interval == "1d")
        .group_by(model.ticker)
        .all()
    )
    # Yahoo interprets the exclusive end date in each market's timezone.
    today = datetime.now(UTC if kind == Kind.CRYPTO else EASTERN).date()
    baseline = today - timedelta(days=365 * 15)
    if repair and repair < today:
        fetch(
            symbols,
            "1d",
            start=repair - timedelta(days=7),
            end=min(today + timedelta(days=1), repair + timedelta(days=31)),
        )
    fetch(symbols, "1h", start=today - timedelta(days=30), end=today + timedelta(days=1))
    fetch(symbols, "5m", start=today - timedelta(days=5), end=today + timedelta(days=1))
    for batch, start in (
        ([s for s in symbols if s not in last], baseline),
        ([s for s in symbols if s in last], min(last.values(), default=today) - timedelta(days=7)),
    ):
        if batch:
            fetch(batch, "1d", start=start, end=today + timedelta(days=1))


@coordinated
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
            from app.models.snapshots import Maintenance

            state = None if heartbeat else db.get(Maintenance, 1)
            refresh_quotes(
                db,
                kind,
                [s for s in symbols if s],
                heartbeat=heartbeat,
                repair=state.missing_from if state else None,
            )
            reconcile(db, items)
            db.commit()


def refresh_markets(*, heartbeat: bool):
    for kind in MARKETS:
        run_refresh(kind, heartbeat)
