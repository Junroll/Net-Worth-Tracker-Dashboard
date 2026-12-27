"""Lumen 2: one gzip stream, one bounded JSON record per line, fixed table order."""

import gzip
import json
import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, date, datetime

from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.services import backups, portable
from app.storage import initialize

MAGIC = b"LUMEN02\n"
BATCH = 1000
MAX_RECORD = 16 * 1024**2
RESERVE = 16 * 1024**2


class BackupError(Exception):
    pass


def space(folder, needed=0):
    free = shutil.disk_usage(folder).free
    if free < needed + RESERVE:
        raise BackupError("Not enough free disk space. Free some space and retry.")
    return free - RESERVE


def tables(complete):
    standard = {"users", "exchange_rate_history", "lumen_records", *portable.ENTITIES}
    return {k: v for k, v in backups.columns().items() if complete or k in standard}


def line(obj):
    data = (
        json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n"
    ).encode()
    if len(data) > MAX_RECORD:
        raise BackupError("One record exceeds the 16 MiB safety limit.")
    return data


def write(db, path, complete, prefs, progress):
    # A read transaction holds a consistent view without copying the database into RAM.
    space(path.parent)
    with db:
        db.execute("BEGIN")
        schema = tables(complete)
        counts = {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in schema}
        total = sum(counts.values())
        done = 0
        with path.open("xb") as out:
            out.write(MAGIC)
            with gzip.GzipFile(filename="", fileobj=out, mode="wb", compresslevel=3) as stream:
                stream.write(
                    line(
                        dict(
                            format="Lumen",
                            version=2,
                            created=datetime.now(UTC).isoformat(),
                            kind="complete" if complete else "standard",
                            preferences=prefs,
                        )
                    )
                )
                for name, cols in schema.items():
                    stream.write(line([name, cols, counts[name]]))
                    cursor = db.execute(f"SELECT {','.join(cols)} FROM {name}")
                    for row in cursor:
                        stream.write(line(row))
                        done += 1
                        if done % BATCH == 0:
                            space(path.parent)
                            progress("Compressing records", int(done * 79 / max(1, total)))
                stream.write(line(["end", done]))
                uncompressed = stream.tell()
        # Extremely repetitive records can exceed the reader's expansion guard.
        # Repack those rare archives at level zero so our own files remain readable.
        if uncompressed > max(RESERVE, path.stat().st_size * 200):
            space(path.parent, uncompressed)
            raw = path.with_suffix(".repack")
            with path.open("rb") as src, raw.open("xb") as dst:
                dst.write(src.read(len(MAGIC)))
                with (
                    gzip.GzipFile(fileobj=src, mode="rb") as reader,
                    gzip.GzipFile(fileobj=dst, mode="wb", compresslevel=0) as writer,
                ):
                    while block := reader.read(512 * 1024):
                        progress("Finishing compression", 79)
                        writer.write(block)
            raw.replace(path)
    progress("Preparing download", 80)


def validate(db, complete):
    from app.services import planner

    for (config,) in db.execute("SELECT config FROM user_settings"):
        planner.read(json.loads(config).get("dashboard", {}))
    if (
        db.execute("PRAGMA foreign_key_check").fetchone()
        or db.execute("PRAGMA quick_check").fetchone()[0] != "ok"
    ):
        raise ValueError("Broken links or damaged tables")
    if db.execute("SELECT count(*) FROM maintenance_state WHERE id=1").fetchone()[0] != 1:
        raise ValueError("Missing maintenance state")
    if db.execute("SELECT 1 FROM users WHERE id!=1").fetchone():
        raise ValueError("Unknown user")
    for currency, day, rate in db.execute("SELECT currency,date,rate FROM exchange_rate_history"):
        if (
            len(currency) != 3
            or not currency.isalpha()
            or not currency.isupper()
            or not 0 < rate < float("inf")
            or date.fromisoformat(day).isoformat() != day
        ):
            raise ValueError("Invalid FX data")
    if complete:
        for t in backups.MARKETS:
            if db.execute(
                f"SELECT 1 FROM {t} WHERE "
                "typeof(close_price) NOT IN ('integer','real') OR close_price<=0 LIMIT 1"
            ).fetchone():
                raise ValueError("Invalid price")

    # Validate references without building a second portable ledger in memory.
    class Lookup:
        def __getitem__(self, pair):
            result = db.execute(
                "SELECT record_id FROM lumen_records WHERE entity=? AND local_id=? AND deleted=0",
                pair,
            ).fetchone()
            if not result:
                raise KeyError(pair)
            return result[0]

    lookup = Lookup()
    for name, key in portable.ENTITIES.items():
        if db.execute(
            f"""SELECT 1 FROM {name} a LEFT JOIN lumen_records r ON r.entity=? AND
                r.local_id=a.{key} AND r.deleted=0 WHERE r.record_id IS NULL LIMIT 1""",
            (name,),
        ).fetchone():
            raise ValueError("Untracked record")
        if db.execute(
            f"""SELECT 1 FROM lumen_records r LEFT JOIN {name} a ON r.local_id=a.{key}
                WHERE r.entity=? AND r.deleted=0 AND a.{key} IS NULL LIMIT 1""",
            (name,),
        ).fetchone():
            raise ValueError("Missing record")
        doc = portable.DOCUMENTS.get(name)
        if doc:
            cols = portable.fields(name)
            for row in db.execute(f"SELECT {','.join(cols)} FROM {name}"):
                data = dict(zip(cols, row, strict=True))
                if data[doc] is not None:
                    data[doc] = json.loads(data[doc])
                portable.mapped(data, name, lookup, exporting=True)


def read(stream, source, db, path, progress):
    # Bound both individual records and cumulative expansion relative to physical
    # storage and compressed input. No fixed ceiling on total archive size.
    size = source.seek(0, 2)
    source.seek(len(MAGIC))
    budget = min(space(path.parent), max(16 * 1024**2, size * 200))

    def next_line():
        nonlocal budget
        data = stream.readline(MAX_RECORD + 1)
        budget -= len(data)
        if len(data) > MAX_RECORD or budget < 0:
            raise BackupError("Archive exceeds safe expansion or available storage.")
        if not data.endswith(b"\n"):
            raise ValueError("Incomplete backup")
        return json.loads(data)

    meta = next_line()
    if (
        meta["format"] != "Lumen"
        or meta["version"] != 2
        or meta["kind"] not in ("standard", "complete")
        or not isinstance(meta["preferences"], dict)
    ):
        raise ValueError("Unsupported format")
    datetime.fromisoformat(meta["created"])
    done = 0
    for name, cols in tables(meta["kind"] == "complete").items():
        table, fields, count = next_line()
        if table != name or fields != cols or type(count) is not int or count < 0:
            raise ValueError("Unexpected table")
        if name in ("maintenance_state", "lumen_records"):
            db.execute(f"DELETE FROM {name}")

        def rows():
            nonlocal done
            for _ in range(count):
                row = next_line()
                if type(row) is not list or len(row) != len(cols):
                    raise ValueError("Invalid record")
                done += 1
                if done % BATCH == 0:
                    space(path.parent)
                    progress("Reading records", 35 + int(50 * source.tell() / size))
                yield row

        db.executemany(
            f"INSERT INTO {name} ({','.join(cols)}) VALUES ({','.join('?' for _ in cols)})", rows()
        )
    if next_line() != ["end", done] or stream.read(1):
        raise ValueError("Invalid end of backup")
    return meta


def read_recovery(source_path, db, progress, cancelled):
    # Only local native recovery copies. Copy a fixed list of data columns into
    # a clean staging schema. Never run SQL supplied by a backup.
    with closing(sqlite3.connect(source_path.resolve().as_uri() + "?mode=ro", uri=True)) as src:
        src.execute("PRAGMA trusted_schema=OFF")
        src.set_progress_handler(cancelled, 10000)
        created, prefs = src.execute(
            "SELECT created,preferences FROM lumen_recovery_info"
        ).fetchone()
        schema = backups.columns()
        rows = {}
        for name, fields in schema.items():
            rows[name] = src.execute(f"SELECT {','.join(fields)} FROM {name}")
        progress("Reading local recovery copy", 40)
        backups.load_tables(db, rows)
        return dict(created=created, kind="complete", preferences=json.loads(prefs))


def check_ledger(engine, cancelled):
    # Decode typed fields and validate settlement math in bounded batches, even
    # for ledgers with millions of transactions.
    from app.database import Base
    from app.services.books import trade_amount
    from app.services.dashboard import snapshot

    with engine.connect() as conn:
        for name in portable.ENTITIES:
            table = Base.metadata.tables[name]
            with conn.execute(table.select()) as rows:
                for index, row in enumerate(rows):
                    if not index % BATCH and cancelled():
                        raise BackupError("Cancelled.")
                    if name == "transactions":
                        if not trade_amount(row.shares, row.price).is_finite():
                            raise ValueError("Invalid transaction")
        # Run the additional full dashboard smoke check only on small ledgers.
        # Large ledgers must never materialize the entire event list here.
        page_count = conn.exec_driver_sql("PRAGMA page_count").scalar()
        page_size = conn.exec_driver_sql("PRAGMA page_size").scalar()
    if page_count * page_size <= 8 * 1024**2:
        with Session(engine) as session:
            json.dumps(snapshot(session, ledger_only=True), allow_nan=False, default=str)


def stage(source_path, path, progress, cancelled, *, recovery=False):
    space(path.parent, source_path.stat().st_size)
    engine = create_engine(URL.create("sqlite", database=str(path)))
    try:
        initialize(engine)
        with closing(sqlite3.connect(path)) as db, source_path.open("rb") as source:
            db.execute("PRAGMA foreign_keys=ON")
            db.set_progress_handler(cancelled, 10000)
            if recovery:
                meta = read_recovery(source_path, db, progress, cancelled)
            elif source.read(len(MAGIC)) == MAGIC:
                with db, gzip.GzipFile(fileobj=source, mode="rb") as stream:
                    meta = read(stream, source, db, path, progress)
            else:
                source.seek(0)
                with gzip.GzipFile(fileobj=source, mode="rb") as stream:
                    meta = backups.legacy(stream)
                if meta["kind"] == "complete":
                    backups.load_tables(db, meta.pop("tables"))
                else:
                    portable.restore_snapshot(db, meta.pop("ledger"))
            progress("Checking records", 88)
            validate(db, meta["kind"] == "complete")
            info = {k: meta[k] for k in ("kind", "preferences", "created")}
            for name in ("accounts", "transactions", "goals", "scheduled_tasks"):
                info[name] = db.execute(f"SELECT count(*) FROM {name}").fetchone()[0]
        progress("Checking balances", 94)
        check_ledger(engine, cancelled)
        return info
    finally:
        engine.dispose()
