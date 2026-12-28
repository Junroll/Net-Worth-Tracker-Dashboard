"""The two application filenames share a lifetime OS lock. SQLite locks writers too."""

import os
from contextlib import contextmanager
from pathlib import Path


class StartupError(RuntimeError):
    pass


BUSY = "Ledger busy. Close other copies of Lumen and local servers, then retry."
AMBIGUOUS = "Ambiguous ledger files. Preserve the profile and its sidecars for recovery."


def private(path):
    if (
        path.is_symlink()
        or path.is_junction()
        or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1))
    ):
        raise StartupError(AMBIGUOUS)


@contextmanager
def reserve(path):
    path = Path(path).absolute()
    shared = path.name in {"lumen.db", "networth-dev.db"}
    lock = path.with_name(".lumen-ledger.lock" if shared else "." + path.name + ".lock")
    private(lock)
    try:
        fd = os.open(lock, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    except OSError:
        raise StartupError("Cannot reserve the ledger. Check profile access.") from None
    try:
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise StartupError(BUSY) from None
        yield
    finally:
        os.close(fd)  # Never unlink an advisory lock file while another opener can see it.


def siblings(path):
    return [Path(str(path) + ext) for ext in ("-wal", "-shm", "-journal")]


def inspect_files(path):
    wal, shm, journal = siblings(path)
    for entry in (path, wal, shm, journal):
        private(entry)
    if not path.exists():
        if any(p.exists() for p in (wal, shm, journal)):
            raise StartupError(AMBIGUOUS)
        return False
    if path.stat().st_size < 512 or (shm.exists() and not wal.exists()):
        raise StartupError(AMBIGUOUS)
    if wal.exists():
        with path.open("rb") as f:
            header = f.read(100)
        if journal.exists() or header[18:20] != b"\x02\x02":
            raise StartupError(AMBIGUOUS)
        if wal.stat().st_size:
            with wal.open("rb") as f:
                prefix = f.read(32)
            if len(prefix) != 32 or prefix[:4] not in (b"7\x7f\x06\x82", b"7\x7f\x06\x83"):
                raise StartupError(AMBIGUOUS)
    if journal.exists() and journal.stat().st_size:
        with journal.open("rb") as f:
            prefix = f.read(8)
        if prefix not in (bytes(8), bytes.fromhex("d9d505f920a163d7")):
            raise StartupError(AMBIGUOUS)
    return True


@contextmanager
def replacement_access(engine):
    # The lifespan owns this file across request and transfer worker threads.
    if getattr(engine, "_lumen_owner", None) == os.getpid():
        yield
    else:
        with reserve(engine.url.database):
            yield
