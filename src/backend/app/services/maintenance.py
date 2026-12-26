"""Serialize cache maintenance with scheduled refreshes. Keep downloads off the UI thread."""

import json
import logging
import math
import threading
from datetime import UTC, datetime, timedelta
from functools import wraps

from sqlalchemy import text, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.models.ledger import LedgerItem, LedgerItemType
from app.models.snapshots import Maintenance
from app.services import snapshots
from app.services.books import today
from app.services.intervals import hour_bounds, prune
from app.services.portfolio import MARKETS

gate = threading.RLock()
busy = threading.Lock()
status = {"running": False}


def coordinated(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        with gate:
            return fn(*args, **kwargs)

    return wrapped


def _table_sizes(conn):
    return dict(
        conn.exec_driver_sql("""SELECT m.tbl_name,sum(d.pgsize)
        FROM dbstat d JOIN sqlite_master m ON d.name=m.name GROUP BY m.tbl_name""").all()
    )


def _estimated_sizes(conn, page_size, used, counts):
    """Weight occupied pages by sampled record widths, counts and index keys."""
    weights = {}
    roots = conn.exec_driver_sql("""SELECT tbl_name, count(*) FROM sqlite_master
        WHERE rootpage > 0 AND type IN ('table','index') GROUP BY tbl_name""")
    for table, trees in roots.all():
        if not table.isidentifier():
            continue
        name = f'"{table}"'
        rows = counts.get(table)
        if rows is None:
            rows = conn.exec_driver_sql(f"SELECT count(*) FROM {name}").scalar()
        weights[table] = trees * page_size
        if not rows:
            continue
        # Sample only bounded aggregates. No ledger values leave SQLite.
        fields = conn.exec_driver_sql("""SELECT name FROM pragma_table_info(?)
            UNION ALL SELECT i.name FROM pragma_index_list(?) l
            JOIN pragma_index_info(l.name) i WHERE i.name IS NOT NULL""", (table, table))
        lengths = [
            f'coalesce(length(CAST("{col}" AS BLOB)),0)'
            for col in fields.scalars() if col.isidentifier()
        ]
        width = " + ".join(lengths) or "0"
        avg = conn.exec_driver_sql(
            f"SELECT avg(bytes) FROM (SELECT {width} AS bytes FROM {name} LIMIT 64)"
        ).scalar()
        weights[table] = max(weights[table], rows * (avg + 8 * trees + len(lengths)))
    # Reserve one page for the schema. The ledger receives any rounding remainder.
    scale = used / (page_size + sum(weights.values()))
    return {name: int(weight * scale) for name, weight in weights.items()}


def usage(engine):
    with engine.connect() as conn:
        size = conn.exec_driver_sql("PRAGMA page_size").scalar()
        total = conn.exec_driver_sql("PRAGMA page_count").scalar() * size
        free = conn.exec_driver_sql("PRAGMA freelist_count").scalar() * size
        groups = {
            "Equities": ["equity_history"],
            "Crypto": ["crypto_history"],
            "Exchange rates": ["exchange_rate_history"],
            "Balance history": ["account_balance_history", "net_worth_history"],
        }
        counts = {
            table: conn.exec_driver_sql(f"SELECT count(*) FROM {table}").scalar()
            for table in ("equity_history", "crypto_history", "accounts", "transactions")
        }
        try:
            pages = _table_sizes(conn)
        except OperationalError as exc:
            if "dbstat" not in str(exc.orig).lower():
                raise
            pages = {}
        estimated = not pages
        if estimated:
            pages = _estimated_sizes(conn, size, total - free, counts)
        values = {name: sum(pages.get(t, 0) for t in tables) for name, tables in groups.items()}
        values["Ledger & system"] = max(0, total - free - sum(values.values()))
        values["Unused space"] = free
        state = conn.exec_driver_sql("SELECT * FROM maintenance_state WHERE id=1").mappings().one()
        job = status
        if not job.get("message"):
            saved = conn.exec_driver_sql("SELECT result FROM maintenance_log WHERE id=1").scalar()
            if saved:
                job = json.loads(saved)
        return dict(
            total=total, free=free, groups=values, estimated=estimated,
            counts=counts, check=dict(state), job=job
        )


def compact(engine):
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.exec_driver_sql("VACUUM")


def clean(db, now):
    prune(db, now)
    for model in MARKETS.values():
        name = model.__tablename__
        # Unknown legacy intervals may be the only evidence for a date.
        # Drop identical duplicates, then expired rows covered by a verified daily close.
        db.execute(
            text(f"""DELETE FROM {name} WHERE id IN (
          SELECT id FROM (SELECT id,row_number() OVER (
            PARTITION BY ticker,date,close_price,provider,adjustment,currency,trading_date
            ORDER BY id DESC) AS n FROM {name} WHERE interval IS NULL) WHERE n>1)""")
        )
        db.execute(
            text(f"""DELETE FROM {name} AS old WHERE old.interval IS NULL
          AND old.provider IS NULL AND old.adjustment IS NULL AND old.currency IS NULL
          AND old.date<:cutoff AND EXISTS(SELECT 1 FROM {name} d
          WHERE d.ticker=old.ticker AND d.interval='1d' AND d.provider='yahoo'
          AND d.currency='USD' AND d.adjustment='auto_adjust' AND d.close_price>0
          AND d.trading_date=date(old.date))"""),
            {"cutoff": str((now - timedelta(days=30)).date())},
        )
    db.execute(
        update(Maintenance).values(
            last_cleanup_date=today(), publication=Maintenance.publication + 1
        )
    )


def rebuild(db, provider, report):
    from app.services.market_data import record_refresh, store_quotes

    now = datetime.now(UTC)
    batches = []
    for kind in MARKETS:
        day = now.date() if kind == LedgerItemType.CRYPTO else today()
        names = sorted(
            {
                a["ticker"].upper()
                for (a,) in db.query(LedgerItem.attributes).filter_by(category=kind)
                if a and a.get("ticker")
            }
        )
        for offset in range(0, len(names), 8):
            for interval, days in (("1d", 365 * 15), ("1h", 30), ("5m", 5)):
                batches.append(
                    (kind, names[offset : offset + 8], interval, day - timedelta(days=days), day)
                )
    db.rollback()
    staged = []
    for index, (kind, names, interval, start, day) in enumerate(batches):
        report(f"Downloading {interval} prices · batch {index + 1} of {len(batches)}")
        rows = provider.history(kind, names, interval, start=start, end=day + timedelta(days=1))
        received = datetime.now(UTC)
        valid = [
            q
            for q in rows
            if q.ticker in names
            and q.interval == interval
            and q.currency == "USD"
            and q.provider == "yahoo"
            and q.adjustment == "auto_adjust"
            and math.isfinite(q.close)
            and q.close > 0
            and start <= q.trading_date <= day
            and (interval != "1h" or hour_bounds(kind, q.timestamp)[1] <= now)
        ]
        for symbol in names:
            times = [q.trading_date for q in valid if q.ticker == symbol]
            if not times or max(times) < day - timedelta(days=5):
                raise ValueError(
                    f"Incomplete {interval} prices for {symbol}. Existing cache retained."
                )
        staged.append((kind, valid, received))
    report("Saving validated prices")
    # Upsert instead of dropping the tables. Older dates or provider gaps survive.
    for kind, rows, received in staged:
        store_quotes(db, kind, rows)
        record_refresh(db, kind, rows, received)
    clean(db, now)
    db.commit()


def run(engine, action):
    from app.services.market_data import local_provider

    global status
    from app.services import automatic, backups

    def report(message):
        global status
        status = {"running": True, "message": message}

    try:
        with gate:
            before = usage(engine)
            with Session(engine, autoflush=False) as db:
                if action == "optimize":
                    backups.checkpoint(engine, "optimize")
                    report("Removing redundant prices")
                    clean(db, datetime.now(UTC))
                    db.commit()
                if action == "rebuild":
                    rebuild(db, local_provider, report)
                if action == "backfill":
                    from app.main import startup_refresh

                    startup_refresh()
                if action != "optimize":
                    report("Checking historical balances")
                    with snapshots.lock:
                        ok = snapshots.refresh(db, force=True)
                else:
                    ok = True
                    snapshots.pending.schedule()
            if action in ("optimize", "rebuild"):
                report("Reclaiming unused space")
                compact(engine)
            after = usage(engine)
            if action == "verify" and automatic.manager:
                automatic.manager.verified(bool(ok and not after["check"]["discrepancies"]))
            status = dict(
                running=False,
                finished=datetime.now(UTC).isoformat(),
                before=before["total"],
                after=after["total"],
                removed=max(
                    0,
                    sum(
                        before["counts"][k] - after["counts"][k]
                        for k in ("equity_history", "crypto_history")
                    ),
                ),
                message=(
                    "Maintenance complete"
                    if ok
                    else "Balance check pending. Missing prices or new edits will be retried."
                ),
            )
            with engine.begin() as conn:
                conn.exec_driver_sql(
                    "INSERT OR REPLACE INTO maintenance_log VALUES(1,?)", (json.dumps(status),)
                )
    except Exception as exc:
        if action == "verify" and automatic.manager:
            automatic.manager.verified(False)
        logging.exception("Local maintenance interrupted")
        status = dict(
            running=False,
            message=str(exc)
            if isinstance(exc, ValueError)
            else "Maintenance interrupted. Check your connection and free disk space, then retry.",
        )
    finally:
        busy.release()


def start(engine, action):
    global status
    if not busy.acquire(blocking=False):
        raise ValueError("Maintenance is already running.")
    status = {"running": True, "message": "Waiting for the current refresh"}
    threading.Thread(target=run, args=(engine, action), daemon=True).start()
    return status


def after_restore(engine):
    # A complete backup also has a gap between its export and the present.
    try:
        start(engine, "backfill")
    except Exception:
        logging.exception("Restore committed. Market refresh deferred.")
        snapshots.pending.schedule()
