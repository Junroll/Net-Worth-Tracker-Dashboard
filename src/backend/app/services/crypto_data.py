"""Crypto entry points retain the 24/7 schedule."""

from app.models.ledger import LedgerItemType as Kind
from app.services.market_data import refresh_quotes, run_refresh


def fetch_and_store_historical_crypto_data(db, base_tickers):
    refresh_quotes(db, Kind.CRYPTO, [s.upper() for s in base_tickers])


def run_crypto_startup_gap_fill():
    run_refresh(Kind.CRYPTO, False)


def run_crypto_heartbeat():
    run_refresh(Kind.CRYPTO, True)
