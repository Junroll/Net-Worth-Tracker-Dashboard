"""Device-local provider boundary. No accounts, balances or transactions cross it."""

import logging
import math
import sys
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime
from functools import cache
from pathlib import Path
from typing import Literal, Protocol

from app.models.ledger import LedgerItemType as Kind
from app.services.books import EASTERN

Interval = Literal["1h", "5m", "1d"]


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
    opening: float | None = None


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


@cache
def _configure_cache():
    # Keep the provider's own cookies, timezone and symbol caches local to Lab.
    if getattr(sys, "_lumen_identity", (None, False))[1]:
        import yfinance as yf

        yf.set_tz_cache_location(str(Path.cwd() / "quotes"))


class YahooLocal:
    """Map provider symbols, time zones and price conventions only at the edge."""

    def history(self, kind, symbols, interval, *, start=None, end=None):
        if not symbols:
            return []
        import pandas as pd
        import yfinance as yf

        _configure_cache()
        crypto = kind == Kind.CRYPTO
        names = {s.upper() + ("-USD" if crypto else ""): s for s in symbols}
        window = (
            dict(start=start.isoformat(), end=end.isoformat())
            if start is not None
            else dict(period="1d")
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
        opens = frame.get("Open") if not crypto and interval in ("5m", "1h") else None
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
            opening = opens.get(name) if isinstance(opens, pd.DataFrame) else opens
            series = series.dropna().sort_index()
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
                first = None
                if opening is not None and dt.astimezone(EASTERN).strftime("%H:%M") == "09:30":
                    value_at_open = opening.get(stamp)
                    if (
                        pd.notna(value_at_open)
                        and math.isfinite(value_at_open)
                        and value_at_open > 0
                    ):
                        first = float(value_at_open)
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
                        first,
                    )
                )
        return quotes
