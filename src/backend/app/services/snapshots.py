"""Publish consistent daily projections only if their input generation still matches."""

import calendar
import logging
import threading
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import delete, insert, select, update

from app.database import SessionLocal, reserve_write
from app.models.fx import Rate
from app.models.snapshots import DailyAccount, DailyWorth, Maintenance
from app.services.books import today
from app.services.portfolio import MARKETS
from app.services.valuation import reconstruct

VERSION = 1
DAY = timedelta(days=1)
lock = threading.Lock()


def six_months(day):
    year, month = divmod(day.year * 12 + day.month - 1 + 6, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def inputs(db, start, end):
    rates = defaultdict(dict)
    prices = defaultdict(dict)
    since = start - timedelta(days=7)
    for code, day, rate in db.query(Rate.currency, Rate.date, Rate.rate).filter(
        Rate.date >= since, Rate.date <= end
    ):
        rates[code][day] = rate
    for kind, model in MARKETS.items():
        for ticker, day, price in (
            db.query(model.ticker, model.trading_date, model.close_price)
            .filter(model.interval == "1d", model.trading_date >= since, model.trading_date <= end)
            .order_by(model.id)
        ):
            prices[kind.value, ticker][day] = price
    return prices, rates


def differences(db, model, rows, through):
    table = model.__table__
    keys = [col.name for col in table.primary_key]

    def indexed(records):
        return {tuple(row[k] for k in keys): dict(row) for row in records if row["date"] <= through}

    old = indexed(db.execute(select(table).where(model.date <= through)).mappings())
    new = indexed(rows)
    return sum(old.get(k) != new.get(k) for k in old.keys() | new.keys())


def refresh(db, day=None, force=False):
    from app.services.dashboard import snapshot

    day = day or today()
    end = day - DAY
    state = db.get(Maintenance, 1)
    if not state:
        return
    generation = state.generation
    prior = state.last_snapshot_date
    full = (
        force
        or state.calculation_version != VERSION
        or not state.next_full_reconciliation
        or state.next_full_reconciliation <= day
    )
    dirty = state.net_worth_dirty_from
    if not full and prior == end and (not dirty or dirty > end) and not state.missing_from:
        return
    ledger = snapshot(db, ledger_only=True)
    first = min((date.fromisoformat(a["start"]) for a in ledger["accounts"]), default=day)
    cutoff = (
        first if full or not prior else min(prior + DAY, dirty or day, state.missing_from or day)
    )
    start = max(first, cutoff)
    prices, rates = inputs(db, start, end)
    db.rollback()  # no write lock while replaying
    accounts, totals, missing = reconstruct(ledger, prices, rates, start, end)
    changes = 0
    if full and prior and not missing:
        changes = differences(db, DailyAccount, accounts, prior) + differences(
            db, DailyWorth, totals, prior
        )
    reserve_write(db)
    result = db.execute(
        update(Maintenance)
        .where(Maintenance.id == 1, Maintenance.generation == generation)
        .values(publication=Maintenance.publication + 1, generation=generation + 1)
    )
    if not result.rowcount:
        db.rollback()
        return False
    state = db.get(Maintenance, 1, populate_existing=True)
    if missing:
        # Keep previous complete snapshots visible. Never publish a partial rebuild.
        state.missing_from = missing
        state.net_worth_dirty_from = min(dirty or start, start)
        db.commit()
        return False
    for model, rows in ((DailyAccount, accounts), (DailyWorth, totals)):
        stmt = delete(model)
        if not full:
            stmt = stmt.where(model.date >= cutoff)
        db.execute(stmt)
        if rows:
            db.execute(insert(model.__table__), rows)
    state.last_snapshot_date = end
    state.last_successful_refresh = datetime.now(UTC).isoformat()
    state.net_worth_dirty_from = None
    state.missing_from = None
    if full:
        state.discrepancies = changes
        state.last_full_reconciliation = day
        state.next_full_reconciliation = six_months(day)
        state.calculation_version = VERSION
    db.commit()
    return True


def run():
    if not lock.acquire(blocking=False):
        return
    try:
        with SessionLocal() as db:
            refresh(db)
    except Exception:
        logging.exception("Daily history update deferred")
    finally:
        lock.release()


class Debounce:
    """Only the live app schedules work, never offline restores or test sessions."""

    def __init__(self):
        self.timer = None
        self.enabled = False
        self.guard = threading.Lock()

    def schedule(self):
        with self.guard:
            if not self.enabled:
                return
            if self.timer:
                self.timer.cancel()
            self.timer = threading.Timer(2, run)
            self.timer.daemon = True
            self.timer.start()


pending = Debounce()


def history(db):
    state = db.get(Maintenance, 1)
    if not state:
        return {}
    start = today() - timedelta(days=5510)
    totals = {
        str(day): [net / 100, assets / 100, debt / 100]
        for day, net, assets, debt in db.query(
            DailyWorth.date,
            DailyWorth.net_worth,
            DailyWorth.total_assets,
            DailyWorth.total_liabilities,
        ).filter(DailyWorth.date >= start)
    }
    balances = defaultdict(dict)
    for key, day, amount in db.query(
        DailyAccount.account_key, DailyAccount.date, DailyAccount.balance
    ).filter(DailyAccount.date >= start):
        balances[key][str(day)] = amount / 100
    return dict(
        totals=totals,
        balances=balances,
        missing=state.missing_from,
        updating=bool(state.net_worth_dirty_from and state.net_worth_dirty_from < today()),
        last=state.last_full_reconciliation,
        next=state.next_full_reconciliation,
        discrepancies=state.discrepancies,
    )
