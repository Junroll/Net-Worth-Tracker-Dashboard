"""The browser and backend replay the same reference cases independently."""

import json
from datetime import date
from pathlib import Path

import pytest

from app.models.transaction import TradeType, Transaction
from app.services.books import balance, decimal, replay
from app.services.transactions import settlement

CASES = json.loads((Path(__file__).parents[3] / "tests/ledger-replay.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_trade_replay(case):
    trades = []
    cash_change = decimal(0)
    for side, units, price, expected in case["trades"]:
        trade = Transaction(
            trade_type=TradeType[side.upper()], shares=decimal(units), price=decimal(price)
        )
        trades.append(trade)
        assert settlement(trade) == decimal(expected)
        cash_change += settlement(trade) * (-1 if side == "Buy" else 1)
    book = replay(trades)
    assert not book.shortfall
    assert book.units == decimal(case["units"])
    assert book.basis == decimal(case["basis"])
    assert book.realized == decimal(case["realized"])
    assert cash_change == decimal(case["cashChange"])


def test_historical_balance_includes_all_entries_on_cutoff():
    first, last = date(2025, 1, 2), date(2025, 1, 3)
    entries = [
        Transaction(trade_type=TradeType.DEPOSIT, shares=decimal("10.01"), date=first),
        Transaction(trade_type=TradeType.WITHDRAW, shares=decimal("2.01"), date=first),
        Transaction(trade_type=TradeType.WITHDRAW, shares=decimal("8"), date=last),
    ]
    assert balance(entries, through=first) == 8
    assert balance(entries) == 0
