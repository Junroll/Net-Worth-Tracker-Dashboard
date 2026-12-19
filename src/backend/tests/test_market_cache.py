from datetime import UTC, date, datetime

import pandas as pd
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.equity import EquityHistory
from app.models.ledger import LedgerItemType as Kind
from app.models.market import migrate_prices
from app.services.market_data import refresh_quotes, store_quotes
from app.services.market_provider import Quote, YahooLocal


def quote(price, interval="1d"):
    return Quote(
        "ABC",
        datetime(2026, 5, 1, 4, tzinfo=UTC),
        date(2026, 5, 1),
        price,
        interval,
        "test",
        "raw",
        "USD",
    )


def test_legacy_rows_are_not_reclassified_or_deleted():
    db = create_engine("sqlite://")
    with db.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE equity_history (id INTEGER PRIMARY KEY,"
            "ticker TEXT, date DATETIME, close_price FLOAT)"
        )
        conn.exec_driver_sql(
            "INSERT INTO equity_history VALUES "
            "(1,'ABC','2025-05-02 04:00:00',12),(2,'ABC','2025-05-02 04:00:00',13)"
        )
    migrate_prices(db)
    migrate_prices(db)
    with Session(db) as session:
        store_quotes(session, Kind.EQUITY, [quote(25), quote(26, "5m"), quote(27)])
        session.commit()
        rows = session.query(EquityHistory).order_by(EquityHistory.id).all()
        assert [(r.close_price, r.interval) for r in rows] == [
            (12, None),
            (13, None),
            (27, "1d"),
            (26, "5m"),
        ]


def test_no_heartbeat_can_hide_missing_daily_data():
    db = create_engine("sqlite://")
    EquityHistory.__table__.create(db)
    calls = []

    class Fake:
        def history(self, kind, symbols, interval, **window):
            calls.append((symbols, interval, window))
            return [quote(8, interval)]

    with Session(db) as session:
        for heartbeat in (True, False, False):
            refresh_quotes(
                session, Kind.EQUITY, ["ABC", "ABC"], heartbeat=heartbeat, provider=Fake()
            )
        assert [i for _, i, _ in calls] == ["1m", "5m", "1d", "5m", "1d"]
        assert all(symbols == ["ABC"] for symbols, _, _ in calls)
        assert calls[2][2]["start"] < calls[4][2]["start"] == date(2026, 5, 1)
        assert session.query(EquityHistory).count() == 3


def test_local_crypto_maps_provider_symbol_and_skips_missing_columns(monkeypatch):
    def download(symbols, **opts):
        assert symbols == ["BTC-USD", "ETH-USD"]
        assert opts["auto_adjust"] is True
        return pd.DataFrame(
            {("Close", "BTC-USD"): [10, 11]},
            index=pd.date_range("2026-05-01", periods=2, freq="min", tz="UTC"),
        )

    monkeypatch.setattr("app.services.market_provider.yf.download", download)
    rows = YahooLocal().history(Kind.CRYPTO, ["BTC", "ETH"], "1m")
    assert len(rows) == 1
    assert (rows[0].ticker, rows[0].close, rows[0].timestamp.minute) == ("BTC", 11, 1)


def test_both_markets_run_at_startup_and_on_heartbeat(monkeypatch):
    from app.services import market_data

    calls = []
    monkeypatch.setattr(
        market_data, "run_refresh", lambda kind, heartbeat: calls.append((kind, heartbeat))
    )
    market_data.refresh_markets(heartbeat=False)
    market_data.refresh_markets(heartbeat=True)
    assert calls == [
        (Kind.EQUITY, False),
        (Kind.CRYPTO, False),
        (Kind.EQUITY, True),
        (Kind.CRYPTO, True),
    ]


def test_backfill_uses_local_provider_and_separate_session(monkeypatch):
    from app.models.crypto import CryptoHistory
    from app.services import market_data

    engine = create_engine("sqlite://")
    CryptoHistory.__table__.create(engine)
    EquityHistory.__table__.create(engine)
    calls = []

    class Provider:
        def history(self, kind, symbols, interval, **window):
            calls.append((kind, symbols, interval))
            return []

    monkeypatch.setattr(market_data, "SessionLocal", lambda: Session(engine))
    monkeypatch.setattr(market_data, "local_provider", Provider())
    for kind, symbol in [(Kind.CRYPTO, "btc"), (Kind.EQUITY, "abc")]:
        market_data.backfill_symbol(kind, symbol)
        assert calls[-2:] == [(kind, [symbol.upper()], "5m"), (kind, [symbol.upper()], "1d")]
    engine.dispose()
