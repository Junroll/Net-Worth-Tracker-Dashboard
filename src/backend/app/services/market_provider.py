"""Device-local provider boundary. No accounts, balances or transactions cross it."""

import logging
import math
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Literal, Protocol
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf

from app.models.ledger import LedgerItemType as Kind

EASTERN = ZoneInfo("America/New_York")
Interval = Literal["1m", "5m", "1d"]


@dataclass(frozen=True)
class Quote:
    ticker: str
    timestamp: datetime
    trading_date: date
    close: float
    interval: Interval
    provider: str
    adjustment: str
    currency: str


class MarketProvider(Protocol):
    def history(
        self,
        kind: Kind,
        symbols: list[str],
        interval: Interval,
        *,
        start: date | None = None,
        end: date | None = None,
    ) -> list[Quote]: ...


class YahooLocal:
    """Map provider symbols, time zones and price conventions only at the edge."""

    def history(self, kind, symbols, interval, *, start=None, end=None):
        if not symbols:
            return []
        crypto = kind == Kind.CRYPTO
        names = {s.upper() + ("-USD" if crypto else ""): s for s in symbols}
        window = (
            dict(start=start.isoformat(), end=end.isoformat())
            if interval == "1d"
            else dict(period="5d" if interval == "5m" else "1d")
        )
        for attempt in range(3):
            try:
                frame = yf.download(
                    list(names), interval=interval, auto_adjust=True, progress=False, **window
                )
                if not frame.empty:
                    break
            except Exception:
                if attempt == 2:
                    raise
                logging.warning("Local quote request failed, retrying")
            if attempt < 2:
                time.sleep(2 ** (attempt + 1))
        if frame.empty:
            return []

        prices = frame["Close"]
        quotes = []
        for name, ticker in names.items():
            if isinstance(prices, pd.DataFrame):
                if name not in prices.columns:
                    continue
                series = prices[name]
            elif len(names) == 1:
                series = prices
            else:
                raise ValueError("Ambiguous batch without ticker columns")
            series = series.dropna().sort_index()
            if interval == "1m":
                series = series.tail(1)
            for stamp, value in series.items():
                if not math.isfinite(value) or value <= 0:
                    continue
                dt = stamp.to_pydatetime()
                # Retain the existing New York midnight convention for date-only bars.
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=EASTERN)
                day = (
                    dt.date()
                    if interval == "1d"
                    else dt.astimezone(UTC if crypto else EASTERN).date()
                )
                quotes.append(
                    Quote(
                        ticker,
                        dt.astimezone(UTC),
                        day,
                        float(value),
                        interval,
                        "yahoo",
                        "auto_adjust",
                        "USD",
                    )
                )
        return quotes
