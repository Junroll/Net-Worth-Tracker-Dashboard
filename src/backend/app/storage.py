"""Initialize a new ledger or open the current schema before starting local jobs."""

import os
import sqlite3
import sys
import tempfile
from contextlib import closing, contextmanager, nullcontext
from pathlib import Path

from .database import Base as Base
from .migrations import history, recovery
from .migrations.access import AMBIGUOUS, BUSY, StartupError, inspect_files, reserve, siblings
from .migrations.classification import classify, planned
from .migrations.validation import require, validate

# Register every mapped table for portable readers, including tables used only by jobs.
from .models import (  # noqa: F401
    account,
    alert,
    constellation,
    crypto,
    equity,
    fx,
    goal,
    ledger,
    scheduled_task,
    setting,
    snapshots,
    transaction,
    user,
)


def upgrade(db, path, steps, *, adopting=False):
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA synchronous=FULL")
    db.execute("PRAGMA locking_mode=EXCLUSIVE")
    db.execute("BEGIN EXCLUSIVE")
    version, pending = history.recognize(db, steps)
    existing = pending is not None
    if existing:
        books = validate(db, historical=version == 0)
    if version == len(steps) and not adopting:
        db.rollback()
        return
    recovery.integrity(db)
    if existing:
        original = recovery.fingerprint(db)
        changes = planned(db) if not version else {}
        expected = recovery.fingerprint(db, changes) if changes else original.copy()
        recovery.expect_additions(expected, changes)
        if path:
            # The backup API cannot read its own write transaction. EXCLUSIVE
            # locking mode retains the file reservation across this empty commit.
            db.commit()
            recovery.backup(db, path, books, original)
            db.execute("BEGIN EXCLUSIVE")
    history.apply(db, steps, version, pending, classify)
    require(history.recognize(db, steps)[0] == len(steps))
    recovery.integrity(db)
    final = validate(db)
    if existing:
        require(books == final and recovery.fingerprint(db) == expected)
    db.commit()
    if adopting:
        require(db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0] == 0)


def publish_new(source, target):
    """Atomic, exclusive rename. Never expose two names, even across process death."""
    if os.name == "nt":
        # On Windows os.rename fails if the destination exists.
        os.rename(source, target)
        return

    # POSIX os.rename would overwrite a racing creator. Use the system's
    # no-replace primitive or fail closed on unsupported filesystems.
    import ctypes
    from ctypes import c_char_p, c_int, c_uint

    libc = ctypes.CDLL(None, use_errno=True)
    src, dst = os.fsencode(source), os.fsencode(target)
    if sys.platform == "darwin":
        libc.renamex_np.argtypes = (c_char_p, c_char_p, c_uint)
        result = libc.renamex_np(src, dst, 0x4)  # RENAME_EXCL
    elif sys.platform == "linux":
        libc.renameat2.argtypes = (c_int, c_char_p, c_int, c_char_p, c_uint)
        result = libc.renameat2(-100, src, -100, dst, 1)  # AT_FDCWD, RENAME_NOREPLACE
    else:
        raise StartupError("Atomic ledger creation is unavailable on this platform.")
    if result:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def create_new(target, alternative, steps):
    # Each attempt owns only its private scratch directory. Never initialize,
    # reuse or remove an unknown file left in the profile by a previous run.
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".lumen-init-") as folder:
        scratch = Path(folder) / "candidate"
        scratch.touch(mode=0o600, exist_ok=False)
        migrate_file(scratch, scratch, steps)
        if not inspect_files(scratch) or any(p.exists() for p in siblings(scratch)):
            raise StartupError(AMBIGUOUS)
        if inspect_files(target) or (alternative and inspect_files(alternative)):
            raise StartupError(AMBIGUOUS)
        recovery.sync_directory(scratch.parent)
        try:
            publish_new(scratch, target)
        except FileExistsError:
            raise StartupError(AMBIGUOUS) from None
        recovery.sync_directory(target.parent)
        recovery.sync_directory(scratch.parent)
        if (
            not inspect_files(target)
            or any(p.exists() for p in siblings(target))
            or (alternative and inspect_files(alternative))
        ):
            raise StartupError(AMBIGUOUS)


def migrate_file(path, target, steps):
    with closing(
        sqlite3.connect(
            path.as_uri() + "?mode=rw",
            uri=True,
            timeout=0,
            isolation_level=None,
            autocommit=sqlite3.LEGACY_TRANSACTION_CONTROL,
        )
    ) as db:
        try:
            upgrade(db, path, steps, adopting=path != target)
            if path != target:
                # Publish without overwriting, while SQLite still owns the
                # old file. Close cleans up the checkpointed old sidecars.
                if inspect_files(target):
                    raise StartupError(AMBIGUOUS)
                os.link(path, target)
                recovery.sync_directory(path.parent)
        except BaseException:
            # Preserve rejected WAL evidence. SQLite may still need to replay
            # a hot rollback journal before it can inspect the catalog.
            db.setconfig(sqlite3.SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, True)
            db.rollback()
            raise


def open_file(path, *, production=False, staging=False):
    path = path.absolute()
    target = path
    try:
        steps = history.read_history()
        exists = inspect_files(path)
        if staging and exists:
            raise StartupError("Restore staging requires a new file.")
        alternative = None
        if production:
            alternative = path.with_name("networth-dev.db")
            if inspect_files(alternative):
                if exists:
                    raise StartupError(AMBIGUOUS)
                path, exists = alternative, True
        elif path.name == "networth-dev.db":
            alternative = path.with_name("lumen.db")
            if inspect_files(alternative):
                raise StartupError(AMBIGUOUS)
        if not exists:
            create_new(target, alternative, steps)
            return
        migrate_file(path, target, steps)
        if path != target:
            if any(p.exists() for p in siblings(path)) or not path.samefile(target):
                raise StartupError(AMBIGUOUS)
            path.unlink()
            recovery.sync_directory(path.parent)
    except StartupError:
        raise
    except Exception as exc:
        if getattr(exc, "sqlite_errorcode", None) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise StartupError(BUSY) from None
        raise StartupError(
            "Cannot verify or upgrade this ledger. Preserve the profile and .lumen-upgrades. "
            "Check disk space and use a compatible Lumen version or verified recovery copy. "
            "Pre-alpha.5 files need the alpha.5 upgrade first."
        ) from None


def initialize(engine, *, staging=False):
    path = engine.url.database
    if path in (None, "", ":memory:"):
        with closing(engine.raw_connection()) as raw:
            upgrade(raw.driver_connection, None, history.read_history())
    else:
        with reserve(path):
            open_file(Path(path), staging=staging)


@contextmanager
def running(engine, app):
    path = Path(engine.url.database)
    desktop = getattr(app.state, "desktop", False)
    # Desktop already owns the reservation before profile setup and ORM imports.
    with nullcontext() if desktop else reserve(path):
        if desktop:
            from .services import automatic

            identifier, lab = app.state.identity
            open_file(path, production=not lab)
            automatic.manager = automatic.Automatic(engine, identifier=identifier, lab=lab)
        else:
            open_file(path)
        engine._lumen_owner = os.getpid()
        try:
            yield
        finally:
            del engine._lumen_owner
            engine.dispose()
