"""Check frozen identity under the shared profile reservation."""

import sys
import tempfile
from pathlib import Path

from .migrations.access import StartupError


def prepare(directory: Path) -> tuple[str, bool]:
    # Embedded in the executable by the PyInstaller runtime hook, never from the environment.
    identity = getattr(sys, "_lumen_identity", None)
    if identity is None:
        raise StartupError("Start the packaged ledger from Lumen.")
    identifier, lab = identity
    if directory.name != identifier:
        raise StartupError("Ledger and desktop profile do not match.")
    if not lab:
        return identity
    if directory.resolve().name != identifier or directory.is_symlink() or directory.is_junction():
        raise StartupError("Invalid Lab directory.")
    for name in (
        "lumen.db",
        "lumen.db-wal",
        "lumen.db-shm",
        "lumen.db-journal",
        "automatic.json",
        ".lumen-recovery",
        "temp",
        "quotes",
        "WebView",
    ):
        path = directory / name
        if path.is_symlink() or path.is_junction() or (path.is_file() and path.stat().st_nlink > 1):
            raise StartupError("Lab requires private files.")
    if not (directory / "lumen.db").exists() and any(
        (directory / ("lumen.db" + ext)).exists() for ext in ("-wal", "-shm", "-journal")
    ):
        raise StartupError("Incomplete Lab database. Preserve it for recovery.")
    scratch = directory / "temp"
    scratch.mkdir(exist_ok=True, mode=0o700)
    tempfile.tempdir = str(scratch)
    return identity
