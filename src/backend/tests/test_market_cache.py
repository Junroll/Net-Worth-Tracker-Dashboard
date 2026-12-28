from datetime import UTC, date, datetime

import pandas as pd
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.equity import EquityHistory
from app.models.ledger import LedgerItemType as Kind
from app.models.market import MarketRefresh
from app.services.market_data import refresh_quotes, store_quotes
from app.services.market_provider import Quote, YahooLocal
from app.storage import initialize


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
    EquityHistory.__table__.create(db)
    with db.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO equity_history(id,ticker,date,close_price) VALUES "
            "(1,'ABC','2025-05-02 04:00:00',12),(2,'ABC','2025-05-02 04:00:00',13)"
        )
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
    MarketRefresh.__table__.create(db)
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
        assert [i for _, i, _ in calls] == ["5m", "1h", "5m", "1d", "1h", "5m", "1d"]
        assert all(symbols == ["ABC"] for symbols, _, _ in calls)
        assert calls[3][2]["start"] < calls[6][2]["start"] == date(2026, 4, 24)
        assert session.query(EquityHistory).count() == 3


def test_local_crypto_maps_provider_symbol_and_skips_missing_columns(monkeypatch):
    def download(symbols, **opts):
        assert symbols == ["BTC-USD", "ETH-USD"]
        assert opts["auto_adjust"] is True
        return pd.DataFrame(
            {("Close", "BTC-USD"): [10, 11]},
            index=pd.date_range("2026-05-01", periods=2, freq="min", tz="UTC"),
        )

    monkeypatch.setattr("yfinance.download", download)
    rows = YahooLocal().history(Kind.CRYPTO, ["BTC", "ETH"], "5m")
    assert len(rows) == 2
    assert (rows[-1].ticker, rows[-1].close, rows[-1].timestamp.minute) == ("BTC", 11, 1)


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


def test_hourly_alignment_and_retention():
    from dataclasses import replace
    from datetime import timedelta

    from app.models.crypto import CryptoHistory
    from app.services.intervals import hourly, prune

    engine = create_engine("sqlite://")
    for model in (EquityHistory, CryptoHistory):
        model.__table__.create(engine)
    end = datetime(2026, 5, 1, 14, 30, tzinfo=UTC)
    bar = replace(quote(13, "5m"), timestamp=end - timedelta(minutes=5))
    assert not list(hourly(Kind.EQUITY, [bar], bar.timestamp))
    (hour,) = hourly(Kind.EQUITY, [bar], end)
    assert hour.timestamp == end - timedelta(hours=1)
    with Session(engine) as db:
        store_quotes(db, Kind.EQUITY, [bar, hour, quote(12)])
        prune(db, end + timedelta(days=6))
        assert {r.interval for r in db.query(EquityHistory)} == {"1d", "1h"}
        prune(db, end + timedelta(days=31))
        assert db.query(EquityHistory).one().interval == "1d"


def test_week_uses_actual_open_and_keeps_hourly_close(monkeypatch):
    from dataclasses import replace

    from app.services.intraday import millis, weekly

    def download(symbols, **options):
        return pd.DataFrame(
            {("Open", "ABC"): [91, 103], ("Close", "ABC"): [100, 105]},
            index=pd.date_range("2026-05-01 09:30", periods=2, freq="h", tz="America/New_York"),
        )

    monkeypatch.setattr("yfinance.download", download)
    engine = create_engine("sqlite://")
    EquityHistory.__table__.create(engine)
    with Session(engine) as db:
        bars = YahooLocal().history(Kind.EQUITY, ["ABC"], "1h")
        store_quotes(db, Kind.EQUITY, bars)
        store_quotes(db, Kind.EQUITY, [replace(bars[0], opening=None, close=101)])
        now = datetime(2026, 5, 3, 18, tzinfo=UTC)
        series = weekly(db, Kind.EQUITY, ["ABC"], now)
        t = millis(datetime(2026, 5, 1, 13, 30, tzinfo=UTC))
        assert series["prices"]["ABC"] == [(t, 91), (t + 3600000, 101), (t + 7200000, 105)]


def test_upgrade_keeps_existing_closes_and_never_fakes_an_open():
    from app.services.intraday import millis, weekly

    engine = create_engine("sqlite://")
    initialize(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql("ALTER TABLE equity_history DROP COLUMN open_price")
        conn.exec_driver_sql("PRAGMA user_version=0")
        conn.exec_driver_sql("""INSERT INTO equity_history(ticker,date,interval,close_price)
            VALUES ('ABC','2026-05-01 13:30:00','1h',101)""")
    initialize(engine)
    initialize(engine)
    with Session(engine) as db:
        now = datetime(2026, 5, 3, 18, tzinfo=UTC)
        series = weekly(db, Kind.EQUITY, ["ABC"], now)
        assert series["prices"]["ABC"] == [(millis(datetime(2026, 5, 1, 14, 30, tzinfo=UTC)), 101)]


def test_derived_first_hour_keeps_open_after_five_minute_prices_expire():
    from dataclasses import replace

    from app.services.intervals import hourly

    start = datetime(2026, 5, 1, 13, 30, tzinfo=UTC)
    last = datetime(2026, 5, 1, 14, 25, tzinfo=UTC)
    bars = [
        replace(quote(97, "5m"), timestamp=start, opening=93),
        replace(quote(106, "5m"), timestamp=last),
    ]
    (bar,) = hourly(Kind.EQUITY, bars, datetime(2026, 5, 1, 14, 30, tzinfo=UTC))
    assert (bar.opening, bar.close) == (93, 106)


def test_evening_crypto_catchup_crosses_utc_midnight(monkeypatch):
    from app.models.crypto import CryptoHistory
    from app.services import market_data

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 22, 1, 0, tzinfo=UTC).astimezone(tz)

    class Provider:
        def history(self, kind, symbols, interval, **window):
            if interval != "5m":
                return []
            assert window["start"] <= date(2026, 12, 21)
            assert window["end"] == date(2026, 12, 23)
            stamps = [datetime(2026, 12, 21, 22, 45, tzinfo=UTC),
                      datetime(2026, 12, 22, 0, 5, tzinfo=UTC)]
            return [Quote("BTC", t, t.date(), 10, interval, "test", "raw", "USD") for t in stamps]

    monkeypatch.setattr(market_data, "datetime", Clock)
    engine = create_engine("sqlite://")
    CryptoHistory.__table__.create(engine)
    MarketRefresh.__table__.create(engine)
    with Session(engine) as db:
        refresh_quotes(db, Kind.CRYPTO, ["BTC"], provider=Provider())
        assert db.query(CryptoHistory).filter_by(interval="5m").count() == 2


def test_clock_tracks_success_per_symbol_even_when_bar_unchanged(monkeypatch):
    from app.services import market_data
    from app.services.dashboard import quote_version

    class Clock(datetime):
        minute = 0

        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 5, 1, 4, cls.minute, tzinfo=UTC).astimezone(tz)

    class Provider:
        def history(self, kind, symbols, interval, **window):
            if Clock.minute == 15:
                raise OSError("offline")
            return [] if Clock.minute == 10 else [quote(12, "5m")]

    monkeypatch.setattr(market_data, "datetime", Clock)
    engine = create_engine("sqlite://")
    initialize(engine)
    with Session(engine) as db:
        versions = []
        for minute in (0, 5, 10, 15):
            Clock.minute = minute
            refresh_quotes(db, Kind.EQUITY, ["ABC", "XYZ"], heartbeat=True, provider=Provider())
            versions.append(quote_version(db))
        assert versions[0] != versions[1] == versions[2] == versions[3]
        receipt = db.query(MarketRefresh).one()
        assert receipt.ticker == "ABC"
        assert receipt.received_us == datetime(2026, 5, 1, 4, 5, tzinfo=UTC).timestamp() * 1e6
        stored_bar = db.query(EquityHistory).filter_by(interval="5m").one()
        assert stored_bar.date == datetime(2026, 5, 1, 4)
