"""Synthetic positions only. Never start the scheduler or open the local database."""

from datetime import datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.models.account import Account
from app.models.crypto import CryptoHistory
from app.models.equity import EquityHistory
from app.models.goal import Goal
from app.models.ledger import LedgerItem
from app.models.transaction import Transaction
from app.models.user import User
from app.routes import goals, ledger, market

DAY = datetime(2026, 1, 5)


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(User(id=1, email="example@example.invalid"))
        session.add_all(
            [
                LedgerItem(
                    account=Account(user_id=1, name="Test", portfolio=False),
                    id=1,
                    user_id=1,
                    name="Bank",
                    category="CASH_CHECKING",
                    value=80,
                ),
                LedgerItem(
                    account=Account(user_id=1, name="Test", portfolio=False),
                    id=2,
                    user_id=1,
                    name="Fund",
                    category="EQUITY",
                    value=30,
                    attributes={"ticker": "TEST", "holdings": 1.5},
                ),
                LedgerItem(
                    account=Account(user_id=1, name="Test", portfolio=False),
                    id=3,
                    user_id=1,
                    name="Car",
                    category="VEHICLE",
                    value=500,
                ),
                LedgerItem(
                    account=Account(user_id=1, name="Test", portfolio=False),
                    id=4,
                    user_id=1,
                    name="Loan",
                    category="AUTO_LOAN",
                    value=200,
                    is_liability=1,
                ),
                LedgerItem(
                    account=Account(user_id=2, name="Test", portfolio=False),
                    id=5,
                    user_id=2,
                    name="Other",
                    category="VEHICLE",
                    value=999,
                ),
                EquityHistory(ticker="TEST", date=datetime(2026, 1, 2), close_price=15),
                EquityHistory(ticker="TEST", date=DAY, close_price=20),
                CryptoHistory(ticker="TEST", date=DAY, close_price=99),
            ]
        )
        for item, kind, qty in [
            (1, "DEPOSIT", 100),
            (1, "WITHDRAW", 20),
            (2, "BUY", 2),
            (2, "SELL", 0.5),
        ]:
            session.add(
                Transaction(ledger_item_id=item, trade_type=kind, price=1, shares=qty, date=DAY)
            )
        session.commit()
        yield session
    engine.dispose()


def test_net_worth_and_distribution(db):
    result = market.get_portfolio_value(db)
    assert result["total_net_worth"] == 410
    assert {row["name"]: row["value"] for row in market.get_wealth_distribution(db)} == {
        "CASH_CHECKING": 80,
        "EQUITY": 30,
        "VEHICLE": 500,
    }


def test_goal_tracks_net_worth(db):
    db.add(
        Goal(
            user_id=1,
            title="Milestone",
            goal_type="TARGET_BALANCE",
            term_length="LONG_TERM",
            target_date=DAY,
            target_amount=1000,
            linked_metric="NET_WORTH",
        )
    )
    db.commit()
    assert goals.get_goals(db)[0]["progress_percentage"] == 41


def test_sync_preserves_manual_values(db):
    ledger.sync_ledger_totals(db)
    assert db.get(LedgerItem, 3).value == 500
    assert db.get(LedgerItem, 4).value == 200


def test_reads_ignore_stale_snapshots_without_persisting(db):
    fund = db.get(LedgerItem, 2)
    fund.attributes = {"ticker": "TEST", "holdings": 100}
    fund.value = 2000
    db.get(LedgerItem, 1).value = 0
    db.commit()
    rows = {row.id: row for row in ledger.get_ledger_items(db=db)}
    assert rows[1].value == 80
    assert rows[2].value == 30
    assert rows[2].attributes["holdings"] == 1.5
    assert market.get_portfolio_value(db)["total_net_worth"] == 410
    assert not db.dirty
    assert fund.value == 2000
    assert fund.attributes["holdings"] == 100


def test_no_history_vs_zero_and_same_symbol(db):
    db.add_all(
        [
            LedgerItem(
                account=Account(user_id=1, name="Test", portfolio=False),
                user_id=1,
                name="Savings",
                category="CASH_SAVINGS",
                value=300,
            ),
            LedgerItem(
                account=Account(user_id=1, name="Test", portfolio=False),
                user_id=1,
                name="Coin",
                category="CRYPTO",
                value=0,
                attributes={"ticker": "TEST", "holdings": 2},
            ),
            Transaction(ledger_item_id=2, trade_type="SELL", shares=1.5, price=20, date=DAY),
            Transaction(ledger_item_id=1, trade_type="WITHDRAW", shares=80, price=1, date=DAY),
        ]
    )
    db.commit()
    ledger.sync_ledger_totals(db)
    result = market.get_portfolio_value(db)
    values = {row["name"]: row["current_value"] for row in result["items"]}
    assert values == {"Bank": 0, "Fund": 0, "Car": 500, "Loan": 200, "Savings": 300, "Coin": 198}
    assert result["distribution"] == market.get_wealth_distribution(db)


def test_valuation_query_count_does_not_scale_with_positions(db):
    from sqlalchemy import event

    db.add_all(
        [
            LedgerItem(
                account=Account(user_id=1, name="Test", portfolio=False),
                user_id=1,
                name=str(i),
                category="EQUITY",
                value=0,
                attributes={"ticker": "TEST", "holdings": 1},
            )
            for i in range(50)
        ]
    )
    db.commit()
    queries = []
    event.listen(db.bind, "before_cursor_execute", lambda *args: queries.append(args[2]))
    assert market.get_portfolio_value(db)["total_net_worth"] == 1410
    assert len(queries) == 3


def test_latest_prices_multiple_symbols_and_exclusive_cutoff(db):
    from app.services.portfolio import latest_prices

    db.add_all(
        [
            EquityHistory(ticker="TEST", date=DAY, close_price=22),
            EquityHistory(ticker="OTHER", date=DAY, close_price=100),
        ]
    )
    db.commit()
    symbols = {"TEST", "OTHER", "MISSING"}
    assert latest_prices(db, EquityHistory, symbols) == {"TEST": 22, "OTHER": 100}
    assert latest_prices(db, EquityHistory, symbols, before=DAY) == {"TEST": 15}
    assert latest_prices(db, CryptoHistory, symbols) == {"TEST": 99}
