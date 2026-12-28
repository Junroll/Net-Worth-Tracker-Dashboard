"""Local backup containers. Only data crosses the trust boundary, never SQLite files or SQL."""

import base64
import json
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path

from app.database import Base

LIMIT = 256 * 1024 * 1024
MARKETS = ("equity_history", "crypto_history")


# Trusted column names and insertion order. Keep local identities for complete offline copies.
def columns():
    tables = {t.name: list(t.columns.keys()) for t in Base.metadata.sorted_tables}
    # A restored archive has never fetched prices on this device.
    tables.pop("market_refresh", None)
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


def legacy(stream):
    """Only version 1 requires the old whole-document decoder."""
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


def export(engine, complete, prefs):
    """Small single-message clients. The desktop UI uses the chunk transport."""
    from app.services import archive

    with tempfile.TemporaryDirectory() as tmp, closing(engine.raw_connection()) as raw:
        path = Path(tmp) / "export.lumen"
        archive.write(raw.driver_connection, path, complete, prefs, lambda *_: None)
        return base64.b64encode(path.read_bytes()).decode("ascii")


@contextmanager
def staged(payload):
    from app.services import archive

    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "incoming.lumen"
        source.write_bytes(base64.b64decode(payload, validate=True))
        path = Path(tmp) / "stage.db"
        yield path, archive.stage(source, path, lambda *_: None, lambda: False)


def recoveries(path):
    return path.parent / ".lumen-recovery"


def recovery_files(engine):
    folder = recoveries(Path(engine.url.database))
    if not folder.is_dir() or folder.is_symlink():
        return []
    return sorted(
        (p.name for p in folder.glob("before-*.sqlite") if p.is_file() and not p.is_symlink()),
        reverse=True,
    )


def checkpoint(engine, reason):
    from app.services import automatic

    if automatic.manager and automatic.manager.prefs:
        save_recovery(Path(engine.url.database), automatic.manager.prefs, lambda *_: None, reason)


def save_recovery(path, prefs, progress, reason="restore"):
    from app.services.archive import space

    folder = recoveries(path)
    folder.mkdir(mode=0o700, exist_ok=True)
    if folder.is_symlink():
        raise ValueError("Invalid recovery directory")
    space(folder, path.stat().st_size)
    now = datetime.now(UTC)
    target = folder / now.strftime(f"before-{reason}-%Y%m%d-%H%M%S-%f.sqlite")
    # Read through a second connection while the caller holds BEGIN IMMEDIATE.
    # Calling backup on the connection with an active write would deadlock.
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        temp = Path(tmp) / "copy.db"
        temp.touch(mode=0o600)
        with closing(sqlite3.connect(path)) as src, closing(sqlite3.connect(temp)) as dst:
            src.backup(
                dst,
                pages=256,
                progress=lambda _, left, n: progress(
                    "Saving recovery copy", int(40 * (n - left) / max(1, n))
                ),
            )
            with dst:
                dst.execute("CREATE TABLE lumen_recovery_info (created TEXT, preferences TEXT)")
                dst.execute(
                    "INSERT INTO lumen_recovery_info VALUES (?,?)",
                    (now.isoformat(), json.dumps(prefs)),
                )
        temp.rename(target)
    return str(target)


def replace(engine, stage=None, prefs=None, progress=lambda *_: None, cancelled=lambda: False):
    """One SQLite transaction. Stage has already passed relational and dashboard checks."""
    from app.migrations.access import replacement_access

    with replacement_access(engine):
        return _replace(engine, stage, prefs, progress, cancelled)


def _replace(engine, stage, prefs, progress, cancelled):
    from app.migrations.validation import validate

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
                    from app.services.archive import space

                    space(path.parent, 2 * path.stat().st_size + Path(stage).stat().st_size)
                    recovery = save_recovery(path, prefs, progress)
                    progress("Replacing ledger", 41)
                    db.set_progress_handler(cancelled, 10000)
                db.execute("DELETE FROM maintenance_log")
                db.execute("DELETE FROM market_refresh")
                for table in reversed(schema):
                    db.execute(f"DELETE FROM main.{table}")
                # Triggers create tombstones as private rows are removed.
                db.execute("DELETE FROM main.lumen_records")
                if stage:
                    for index, (table, cols) in enumerate(schema.items()):
                        progress(
                            "Restoring " + table.replace("_", " "),
                            45 + int(48 * index / len(schema)),
                        )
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
                validate(db)
                if cancelled():
                    raise sqlite3.OperationalError("interrupted")
                if stage:
                    progress("Finishing restore", 99)
                from app.services import automatic

                if automatic.manager:
                    automatic.manager.reset(bool(stage))
        except Exception:
            if recovery and cancelled():
                Path(recovery).unlink(missing_ok=True)
            raise
        finally:
            db.set_progress_handler(None, 0)
            if stage:
                db.execute("DETACH DATABASE incoming")
    return recovery
