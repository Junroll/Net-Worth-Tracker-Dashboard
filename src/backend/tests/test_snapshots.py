from datetime import date, timedelta

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.fx import Rate
from app.models.snapshots import DailyWorth, Maintenance
from app.schemas.dashboard import Command
from app.services import snapshots
from app.services.books import today
from app.services.dashboard_commands import apply
from app.storage import initialize


@pytest.fixture
def ledger(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    initialize(engine)
    with Session(engine, autoflush=False) as db:
        yield db
    engine.dispose()


def post(db, **kwargs):
    key = apply(db, Command(**kwargs), BackgroundTasks())
    db.commit()
    return key


def test_reconciliation_independent_of_dirty_flag(ledger):
    db = ledger
    now = today()
    assert snapshots.six_months(date(2023, 8, 31)) == date(2024, 2, 29)
    key = post(
        db, op="create", name="Bank", type="Checking", amount=100, day=now - timedelta(days=12)
    )
    assert snapshots.refresh(db)
    assert db.query(DailyWorth).count() == 12
    assert snapshots.refresh(db) is None
    post(db, op="edit", name="Renamed", key=key)
    assert db.get(Maintenance, 1).net_worth_dirty_from is None
    for n in (4, 8, 3):
        post(db, op="transaction", type="Deposit", key=key, amount=5, day=now - timedelta(days=n))
    assert db.get(Maintenance, 1).net_worth_dirty_from == now - timedelta(days=8)
    assert snapshots.refresh(db)
    assert db.get(DailyWorth, now - timedelta(days=9)).net_worth == 10000
    assert db.get(DailyWorth, now - timedelta(days=1)).net_worth == 11500
    assert snapshots.refresh(db, force=True)
    state = db.get(Maintenance, 1)
    assert state.discrepancies == 0
    db.get(DailyWorth, now - timedelta(days=9)).net_worth = 1
    db.commit()
    assert state.net_worth_dirty_from is None
    assert snapshots.refresh(db, state.next_full_reconciliation)
    assert db.get(DailyWorth, now - timedelta(days=9)).net_worth == 10000
    assert state.discrepancies == 1


def test_fx_gap_then_transfer_and_price_correction(ledger):
    db = ledger
    first = today() - timedelta(days=2)
    second = first + timedelta(days=1)
    bank = post(db, op="create", name="Bank", type="Checking", amount=100, day=first)
    foreign = post(db, op="create", name="Foreign", type="Savings", currency="INR", day=first)
    post(
        db,
        op="transaction",
        type="Transfer",
        key=bank,
        other=foreign,
        amount=10,
        received=810,
        day=first,
    )
    assert snapshots.refresh(db) is False
    assert db.get(Maintenance, 1).missing_from == first
    assert not db.query(DailyWorth).count()
    db.add(Rate(currency="INR", date=first, rate=90))
    db.commit()
    assert snapshots.refresh(db)
    data = snapshots.history(db)
    assert data["balances"][foreign][str(first)] == 810
    assert data["totals"][str(first)][0] == 99
    db.add(Rate(currency="INR", date=second, rate=81))
    db.commit()
    assert snapshots.refresh(db)
    assert db.get(DailyWorth, second).net_worth == 10000
    assert db.get(DailyWorth, first).net_worth == 9900


def test_racing_edit_cannot_be_cleared(ledger, monkeypatch):
    db = ledger
    start = today() - timedelta(days=3)
    key = post(db, op="create", name="Cash", type="Checking", day=start, amount=50)
    original = snapshots.reconstruct

    def concurrent(*args):
        with Session(db.get_bind(), autoflush=False) as other:
            post(other, op="transaction", key=key, type="Deposit", day=start, amount=2)
        return original(*args)

    monkeypatch.setattr(snapshots, "reconstruct", concurrent)
    assert snapshots.refresh(db) is False
    assert db.get(Maintenance, 1).net_worth_dirty_from
    monkeypatch.setattr(snapshots, "reconstruct", original)
    assert snapshots.refresh(db)
    assert db.get(DailyWorth, start).net_worth == 5200


def test_portfolio_replay_matches_cash_and_market_history(ledger):
    from datetime import datetime

    from app.models.equity import EquityHistory
    from app.models.snapshots import DailyAccount
    from app.services.dashboard import snapshot

    db = ledger
    start = today() - timedelta(days=3)
    key = post(
        db,
        op="create",
        name="Retirement",
        type="Retirement",
        day=start,
        amount=20,
        stocks={"XYZ": [2, 10]},
    )
    post(db, op="create", name="Card", type="Credit card", amount=5, day=start)
    assert not snapshots.refresh(db)
    db.add(
        EquityHistory(
            ticker="XYZ",
            date=datetime.combine(start, datetime.min.time()),
            interval="1d",
            trading_date=start,
            close_price=12,
        )
    )
    db.commit()
    assert snapshots.refresh(db)
    account = db.get(DailyAccount, (key, start))
    assert account.invested_balance == 2400
    worth = db.get(DailyWorth, start)
    assert worth.net_worth == account.balance - 500
    assert worth.total_liabilities == 500
    assert snapshot(db)["historyCache"]["totals"][str(start)][0] == worth.net_worth / 100
    db.query(EquityHistory).one().close_price = 15
    db.commit()
    assert snapshots.refresh(db)
    assert db.get(DailyAccount, (key, start)).invested_balance == 3000
