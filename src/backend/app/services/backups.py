"""Local backup containers. Only data crosses the trust boundary, never SQLite files or SQL."""

import base64
import gzip
import json
import os
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import Base
from app.services import portable
from app.storage import initialize

LIMIT = 256 * 1024 * 1024
MARKETS = ("equity_history", "crypto_history")


# Trusted column names and insertion order. Keep local identities for complete offline copies.
def columns():
    tables = {t.name: list(t.columns.keys()) for t in Base.metadata.sorted_tables}
    tables["users"] = ["id"]
    tables["lumen_records"] = [
        "record_id",
        "entity",
        "local_id",
        "revision",
        "deleted",
        "acknowledged_revision",
    ]
    return tables


def dump(conn, complete, prefs):
    data = dict(
        format="Lumen",
        version=1,
        created=datetime.now(UTC).isoformat(),
        kind="complete" if complete else "standard",
        preferences=prefs,
    )
    if complete:
        data["tables"] = {
            name: conn.execute(f"SELECT {','.join(cols)} FROM {name}").fetchall()
            for name, cols in columns().items()
        }
    else:
        data["ledger"] = portable.export_snapshot(conn)
    raw = json.dumps(data, allow_nan=False, separators=(",", ":")).encode()
    if len(raw) > LIMIT:
        raise ValueError("Backup exceeds size limit")
    return gzip.compress(raw, compresslevel=3)


def export(engine, complete, prefs):
    with closing(engine.raw_connection()) as src, closing(sqlite3.connect(":memory:")) as copy:
        src.driver_connection.backup(copy)
        return base64.b64encode(dump(copy, complete, prefs)).decode("ascii")


def read_file(payload):
    import io

    with gzip.GzipFile(fileobj=io.BytesIO(base64.b64decode(payload, validate=True))) as stream:
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError("Too large")
    data = json.loads(raw)
    if (
        data["format"] != "Lumen"
        or data["version"] != 1
        or data["kind"] not in ("standard", "complete")
    ):
        raise ValueError("Unsupported format")
    datetime.fromisoformat(data["created"])
    if not isinstance(data["preferences"], dict):
        raise ValueError("Invalid preferences")
    return data


def load_tables(conn, tables):
    schema = columns()
    if set(tables) != set(schema):
        raise ValueError("Incompatible backup")
    with conn:
        for table, cols in schema.items():
            if table in ("maintenance_state", "lumen_records"):
                conn.execute(f"DELETE FROM {table}")
            conn.executemany(
                f"INSERT INTO {table} ({','.join(cols)}) VALUES ({','.join('?' for _ in cols)})",
                tables[table],
            )
        if conn.execute("SELECT count(*) FROM maintenance_state WHERE id=1").fetchone()[0] != 1:
            raise ValueError("Missing maintenance state")
        if conn.execute("SELECT 1 FROM users WHERE id!=1").fetchone():
            raise ValueError("Unknown user")
        if conn.execute("SELECT 1 FROM exchange_rate_history WHERE rate<=0").fetchone():
            raise ValueError("Invalid FX data")
        for table in MARKETS:
            if conn.execute(f"SELECT 1 FROM {table} WHERE close_price<=0").fetchone():
                raise ValueError("Invalid price")
    portable.export_snapshot(conn)


@contextmanager
def staged(payload):
    from app.services.dashboard import snapshot

    data = read_file(payload)
    with tempfile.TemporaryDirectory(prefix="lumen-import-") as folder:
        path = Path(folder) / "stage.db"
        engine = create_engine("sqlite:///" + str(path))
        try:
            initialize(engine)
            with closing(sqlite3.connect(path)) as db:
                db.execute("PRAGMA foreign_keys=ON")
                if data["kind"] == "complete":
                    load_tables(db, data["tables"])
                else:
                    portable.restore_snapshot(db, data["ledger"])
                if db.execute("PRAGMA foreign_key_check").fetchone():
                    raise ValueError("Broken links")
                if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise ValueError("Invalid database")
                info = {name: data[name] for name in ("preferences", "kind", "created")}
                for t in ("accounts", "transactions", "goals", "scheduled_tasks"):
                    info[t] = db.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
            with Session(engine) as session:
                json.dumps(snapshot(session), allow_nan=False, default=str)
        finally:
            engine.dispose()
        yield path, info


def recoveries(path):
    return path.parent / ".lumen-recovery"


def save_recovery(conn, path, prefs):
    folder = recoveries(path)
    folder.mkdir(mode=0o700, exist_ok=True)
    target = folder / datetime.now(UTC).strftime("before-restore-%Y%m%d-%H%M%S-%f.lumen")
    data = dump(conn, True, prefs)
    with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    return str(target)


def replace(engine, stage=None, prefs=None):
    """One SQLite transaction. Stage has already passed relational and dashboard checks."""
    schema = columns()
    recovery = None
    with closing(engine.raw_connection()) as raw:
        db = raw.driver_connection
        path = Path(db.execute("PRAGMA database_list").fetchone()[2])
        if stage:
            db.execute("ATTACH DATABASE ? AS incoming", (str(stage),))
        try:
            with db:
                db.execute("PRAGMA secure_delete=ON")
                db.execute("BEGIN IMMEDIATE")
                generation, publication = db.execute(
                    "SELECT generation,publication FROM maintenance_state WHERE id=1"
                ).fetchone()
                if stage:
                    recovery = save_recovery(db, path, prefs)
                db.execute("DELETE FROM maintenance_log")
                for table in reversed(schema):
                    db.execute(f"DELETE FROM main.{table}")
                # Triggers create tombstones as private rows are removed.
                db.execute("DELETE FROM main.lumen_records")
                if stage:
                    for table, cols in schema.items():
                        if table == "lumen_records":
                            db.execute("DELETE FROM main.lumen_records")
                        fields = ",".join(cols)
                        db.execute(
                            f"INSERT INTO main.{table} ({fields}) "
                            f"SELECT {fields} FROM incoming.{table}"
                        )
                else:
                    db.execute(
                        "INSERT INTO maintenance_state(id,generation,publication) VALUES(1,0,0)"
                    )
                db.execute(
                    "UPDATE maintenance_state SET generation=?,publication=? WHERE id=1",
                    (generation + 1, publication + 1),
                )
                if db.execute("PRAGMA main.foreign_key_check").fetchone():
                    raise ValueError("Restore violates account links")
        finally:
            if stage:
                db.execute("DETACH DATABASE incoming")
    return recovery
