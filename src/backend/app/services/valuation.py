"""Chronological daily replay. Never mark a missing price or FX rate as zero."""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from app.services.books import decimal, money

INFLOWS = {
    "Deposit",
    "Interest",
    "Dividend",
    "Statement",
    "Charge",
    "Borrow",
    "Paycheck",
    "Freelance / Contract",
    "Other income",
    "Business income",
    "Rental income",
    "Gift",
}
CASH = {"Checking", "Savings", "Physical cash", "Other cash"}
DEBTS = {"Loan", "Credit card", "Other liability"}
PORTFOLIOS = {"Brokerage", "Retirement", "Crypto", "Education", "Other investment"}


def cents(amount):
    return int(money(amount) * 100)


def lookup(series, day, limit=7):
    for offset in range(limit + 1):
        value = series.get(day - timedelta(days=offset))
        if value is not None:
            return value
    return None


class Position:
    def __init__(self, account):
        self.account = account
        self.funds = Decimal(0)
        self.units = defaultdict(Decimal)

    def apply(self, event):
        kind = event["type"]
        amount = decimal(event.get("amount", 0))
        movement = -amount if kind in ("Buy", "Payment") else amount
        if event.get("other") == self.account["id"]:
            self.funds += (
                decimal(event.get("received", movement)) if kind == "Transfer" else movement
            )
        elif event.get("symbol"):
            if event.get("internal"):
                self.funds += movement
            self.units[event["symbol"]] += decimal(event["units"]) * (1 if kind == "Buy" else -1)
        elif kind == "Valuation":
            self.funds = amount
        else:
            self.funds += amount if kind in INFLOWS else -amount
        self.funds = money(self.funds)

    def value(self, day, prices):
        a = self.account
        invested = 0
        for s, units in self.units.items():
            if not units:
                continue
            kind = "CRYPTO" if a["type"] == "Crypto" else "EQUITY"
            price = lookup(prices.get((kind, s), {}), day, 0 if kind == "CRYPTO" else 7)
            if price is None:
                return None
            invested += cents(units * decimal(price))
        cash = cents(self.funds) if a["type"] in CASH | PORTFOLIOS else 0
        return dict(
            date=day,
            account_key=a["key"],
            currency=a["currency"],
            balance=cents(self.funds) + invested,
            cash_balance=cash,
            invested_balance=invested,
        )


def reconstruct(ledger, prices, rates, start, end):
    positions = [Position(a) for a in ledger["accounts"]]
    changes = defaultdict(list)
    for a in ledger["accounts"]:
        for mark in a["marks"]:
            changes[mark["date"]].append(
                dict(mark, id=a["id"], type="Buy" if mark.get("symbol") else "Deposit")
            )
    for event in ledger["events"]:
        changes[event["date"]].append(event)
    dates = iter(sorted(changes))
    pending = next(dates, None)
    accounts = []
    totals = []
    day = start
    while day <= end:
        key = str(day)
        while pending and pending <= key:
            for event in changes[pending]:
                positions[event["id"]].apply(event)
                if "other" in event and event["other"] != event["id"]:
                    positions[event["other"]].apply(event)
            pending = next(dates, None)
        assets = debts = cash = equities = crypto = Decimal(0)
        daily = []
        for pos in positions:
            a = pos.account
            if a["start"] > key or (a.get("closed") and a["closed"] <= key):
                continue
            row = pos.value(day, prices)
            if row is None:
                return accounts, totals, day
            daily.append(row)
            if not a["include"]:
                continue
            code = a["currency"]
            rate = 1 if code == "USD" else lookup(rates.get(code, {}), day)
            if not rate:
                return accounts, totals, day
            divisor = decimal(rate) * 100
            amount = row["balance"] / divisor
            if a["type"] in DEBTS:
                debts += amount
            else:
                assets += amount
                cash += row["cash_balance"] / divisor
                if a["type"] == "Crypto":
                    crypto += row["invested_balance"] / divisor
                else:
                    equities += row["invested_balance"] / divisor
        accounts.extend(daily)
        totals.append(
            dict(
                date=day,
                total_assets=cents(assets),
                total_liabilities=cents(debts),
                net_worth=cents(assets - debts),
                available_cash=cents(cash),
                equities=cents(equities),
                crypto=cents(crypto),
                invested=cents(equities + crypto),
            )
        )
        day += timedelta(days=1)
    return accounts, totals, None
