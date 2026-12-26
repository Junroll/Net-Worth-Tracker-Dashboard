"""Short-lived, token-scoped backup jobs for the web and native transports."""

import base64
import logging
import os
import secrets
import tempfile
import threading
import time
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from fastapi import HTTPException

from app.services import archive, backups, maintenance

CHUNK = 512 * 1024
jobs = {}
lock = threading.RLock()


class Job:
    def __init__(self, engine):
        self.engine = engine
        self.temp = tempfile.TemporaryDirectory(prefix="lumen-transfer-")
        self.root = Path(self.temp.name)
        self.file = self.root / "archive"
        self.stage = self.root / "stage.db"
        self.output = None
        self.token = secrets.token_hex(24)
        self.stop = threading.Event()
        self.abandoned = False
        self.state = {"phase": "upload", "percent": 0}
        self.touched = time.monotonic()
        self.offset = 0
        self.written = 0
        self.preview = None

    def progress(self, label, percent):
        if self.stop.is_set():
            raise archive.BackupError("Cancelled.")
        self.state = {"phase": "working", "label": label, "percent": percent}

    def cleanup(self):
        jobs.pop(self.token, None)
        if self.output:
            self.output.unlink(missing_ok=True)
        self.alarm.cancel()
        self.temp.cleanup()

    def expire(self):
        with lock:
            if self.token not in jobs:
                return
            if time.monotonic() - self.touched >= 900:
                if self.state["phase"] != "working":
                    self.cleanup()
                    return
                self.stop.set()
            self.timer()

    def timer(self):
        timer = threading.Timer(120, self.expire)
        self.alarm = timer
        timer.daemon = True
        timer.start()

    def launch(self, fn, *args):
        self.progress("Preparing", 0)

        def run():
            try:
                state = fn(*args)
            except Exception as exc:
                if self.stop.is_set():
                    message = "Cancelled."
                elif isinstance(exc, archive.BackupError):
                    message = str(exc)
                elif isinstance(exc, HTTPException):
                    message = exc.detail
                elif isinstance(exc, OSError) or "disk is full" in str(exc):
                    message = "Check free disk space and file permissions."
                else:
                    logging.exception("Backup operation failed")
                    message = "Could not process this backup. Check the file and its compatibility."
                state = {"phase": "error", "error": message}
            with lock:
                self.state = state
                if self.abandoned:
                    self.cleanup()

        threading.Thread(target=run, daemon=True).start()

    def export(self, op):
        with closing(self.engine.raw_connection()) as raw:
            archive.write(
                raw.driver_connection, self.file, op.complete, op.preferences, self.progress
            )
        return {"phase": "download", "size": self.file.stat().st_size}

    def inspect(self, recovery):
        if recovery:
            if recovery not in backups.recovery_files(self.engine):
                raise archive.BackupError("Recovery copy unavailable.")
            path = backups.recoveries(Path(self.engine.url.database)) / recovery
        else:
            path = self.file
        self.progress("Validating backup", 35)
        self.preview = archive.stage(
            path, self.stage, self.progress, self.stop.is_set, recovery=bool(recovery)
        )
        if not recovery:
            self.file.unlink()
        return {"phase": "preview", "info": self.preview}

    def restore(self, op, exclusive):
        with exclusive():
            path = backups.replace(
                self.engine, self.stage, op.preferences, self.progress, self.stop.is_set
            )
            maintenance.status = {"running": False}
        maintenance.after_restore(self.engine)
        return {"phase": "done", "recovery": path, "preferences": self.preview["preferences"]}


def transfer(engine, op, exclusive):
    with lock:
        if op.step in ("export", "upload", "recover"):
            if len(jobs) >= 4:
                raise archive.BackupError("Close other backup sessions before starting another.")
            archive.space(tempfile.gettempdir(), op.size)
            job = Job(engine)
            jobs[job.token] = job
            job.timer()
            if op.step == "export":
                job.launch(job.export, op)
            elif op.step == "recover":
                job.launch(job.inspect, op.recovery)
            return {"token": job.token}
        job = jobs.get(op.token)
        if not job or engine is not job.engine:
            raise archive.BackupError("Backup session expired. Start again.")
        job.touched = time.monotonic()
        phase = job.state["phase"]
        if op.step == "status":
            return job.state
        if op.step == "interrupt":
            if phase == "working":
                job.stop.set()
            return {}
        if op.step == "cancel":
            job.abandoned = True
            if phase == "working":
                job.stop.set()
            else:
                job.cleanup()
            return {}
        if op.step == "append" and phase == "upload" and job.offset == op.offset:
            if len(op.file) > 700000:
                raise archive.BackupError("Chunk too large.")
            data = base64.b64decode(op.file, validate=True)
            if not 0 < len(data) <= CHUNK:
                raise archive.BackupError("Invalid chunk.")
            archive.space(job.root, len(data))
            with job.file.open("ab") as out:
                job.offset += out.write(data)
            return {}
        if op.step == "inspect" and phase == "upload" and job.offset:
            job.launch(job.inspect, None)
            return {}
        if op.step == "read" and phase == "download" and job.offset == op.offset:
            with job.file.open("rb") as src:
                src.seek(op.offset)
                data = src.read(CHUNK)
                job.offset += len(data)
            return {"file": base64.b64encode(data).decode()}
        if op.step == "restore" and phase == "preview" and op.confirm == "RESTORE":
            job.launch(job.restore, op, exclusive)
            return {}
        raise archive.BackupError("Unexpected backup step.")


def reserve_download(folder):
    """Atomically reserve a private filename, even on coarse system clocks."""
    prefix = datetime.now(UTC).strftime("Lumen-%Y%m%d-%H%M%S-")
    fd, name = tempfile.mkstemp(prefix=prefix, suffix=".lumen", dir=folder)
    return fd, Path(name)


def desktop_save(payload, destination=None):
    # The path comes from the native dialog outside the untrusted payload.
    with lock:
        job = jobs.get(payload["token"])
        if not job or job.state["phase"] != "download" or payload["offset"] != job.written:
            raise ValueError("Invalid download")
        if not job.output:
            job.destination = Path(destination) if destination else None
            if job.destination and job.destination.suffix.lower() != ".lumen":
                raise ValueError("Invalid extension")
            folder = job.destination.parent if job.destination else Path.home() / "Downloads"
            if not job.destination:
                folder.mkdir(exist_ok=True)
            archive.space(folder, job.state["size"])
            fd, name = tempfile.mkstemp(prefix=".lumen-", suffix=".part", dir=folder)
            os.close(fd)
            job.output = Path(name)
        data = base64.b64decode(payload["file"], validate=True)
        if not 0 < len(data) <= CHUNK + 128:
            raise ValueError("Invalid data")
        with job.output.open("ab") as out:
            job.written += out.write(data)
            if payload["last"]:
                out.flush()
                os.fsync(out.fileno())
        if payload["last"]:
            target = job.destination
            if target is None:
                fd, target = reserve_download(job.output.parent)
                os.close(fd)
            try:
                os.replace(job.output, target)
            except OSError:
                if not job.destination:
                    target.unlink(missing_ok=True)
                raise
            job.output = None
            return {"name": target.name}
        return {}
