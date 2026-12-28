"""Desktop-only scheduling. Policy and ownership never travel with a ledger."""

import base64
import gzip
import hashlib
import json
import os
import secrets
import sys
import tempfile
import threading
import time
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from app.services import archive, maintenance

CHUNK = 512 * 1024
manager = None


def vault():
    # Explicit native backends only. Do not fall back to a plaintext store.
    if sys.platform == "darwin":
        from keyring.backends.macOS import Keyring
    elif sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring as Keyring
    else:
        from keyring.backends.SecretService import Keyring
    return Keyring()


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def content_id(path):
    # Exclude the creation time and gzip metadata from change detection.
    with path.open("rb") as src:
        src.read(len(archive.MAGIC))
        with gzip.GzipFile(fileobj=src) as stream:
            header = json.loads(stream.readline())
            del header["created"]
            result = hashlib.sha256(archive.line(header))
            while chunk := stream.read(CHUNK):
                result.update(chunk)
    return result.hexdigest()


def publish(source, target, password):
    """Stream the same LUMEN02! frames as core/backup.ts into a private sibling."""
    if password:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        header = b"LUMEN02!" + os.urandom(24)
        key = hashlib.pbkdf2_hmac("sha256", password.encode(), header[8:24], 600000, 32)
        cipher = AESGCM(key)
    checksum = hashlib.sha256()
    fd, name = tempfile.mkstemp(dir=target.parent, suffix=".part")
    temp = Path(name)
    try:
        with os.fdopen(fd, "wb") as out, source.open("rb") as src:
            if password:
                checksum.update(header)
                out.write(header)
            size = source.stat().st_size
            index = 0
            while data := src.read(CHUNK):
                if password:
                    data = cipher.encrypt(
                        header[24:] + index.to_bytes(4, "big"),
                        data,
                        header + bytes([src.tell() == size]),
                    )
                    index += 1
                checksum.update(data)
                out.write(data)
            out.flush()
            os.fsync(out.fileno())
        if digest(temp) != checksum.hexdigest():
            raise ValueError("Incomplete backup")
        if target.exists():
            raise FileExistsError
        os.replace(temp, target)
        return checksum.hexdigest()
    finally:
        temp.unlink(missing_ok=True)


class Automatic:
    def __init__(self, engine, *, identifier="app.lumen.local", lab=False):
        self.service = identifier + ".backups"
        self.prefix = "Lumen-Lab-auto-" if lab else "Lumen-auto-"
        self.engine = engine
        self.path = Path(engine.url.database).resolve().with_name("automatic.json")
        self.lock = threading.RLock()
        self.running = False
        self.ready = False
        self.prefs = {}
        self.selected = None
        self.state = dict(
            enabled=False,
            hours=24,
            keep=3,
            complete=False,
            folder="",
            secret="",
            history=[],
            epoch=secrets.token_hex(12),
            last=0,
            checked=0,
            paused=False,
            error="",
            fingerprint="",
        )
        if lab:
            self.state["owner"] = identifier
        if self.path.exists():
            try:
                policy = json.loads(self.path.read_text(encoding="utf8"))
                if lab and (policy.get("owner") != identifier or any(
                    not item["name"].startswith(self.prefix)
                    or Path(item["name"]).name != item["name"] for item in policy.get("history", [])
                )):
                    raise ValueError("Foreign backup policy")
                self.state.update(policy)
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                self.state.update(
                    enabled=False, error="Backup settings unreadable. Check Settings."
                )

    def commit(self, **changes):
        updated = {**self.state, **changes}
        fd, name = tempfile.mkstemp(dir=self.path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf8") as f:
                json.dump(updated, f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(name, self.path)
            self.state = updated
        finally:
            Path(name).unlink(missing_ok=True)

    def reset(self, restore):
        # Called under maintenance.busy, before committing the destructive operation.
        with self.lock:
            self.commit(
                epoch=secrets.token_hex(12),
                last=0,
                checked=0,
                fingerprint="",
                enabled=restore and self.state["enabled"],
                paused=False,
                error="",
            )

    def verified(self, ok):
        with self.lock:
            if not self.state["enabled"] and not self.state["paused"]:
                return
            self.commit(
                paused=not ok,
                error=""
                if ok
                else "Automatic backups paused. Review balances and run Verify again.",
            )

    def status(self):
        s = self.state
        return {
            k: s[k]
            for k in ("enabled", "hours", "keep", "complete", "folder", "last", "paused", "error")
        } | dict(
            running=self.running,
            protected=bool(s["secret"]),
            next=s["checked"] + s["hours"] * 3600 if s["checked"] else 0,
            history=[
                dict(id=h["id"], name=h["name"], size=h["size"], previous=h["epoch"] != s["epoch"])
                for h in s["history"]
            ],
        )

    def configure(self, op):
        s = self.state
        enabled = bool(op["enabled"])
        folder = self.selected if op.get("useSelection") else s["folder"]
        if enabled and (not folder or not Path(folder).is_dir()):
            raise ValueError("Choose a backup folder.")
        if op["hours"] not in (1, 6, 12, 24, 168) or op["keep"] not in (1, 3, 5, 10):
            raise ValueError("Invalid backup schedule.")
        secret = s["secret"] if enabled and op.get("protected") else ""
        if enabled and op.get("protected"):
            password = op.get("password")
            if password:
                secret = secrets.token_hex(16)
                try:
                    store = vault()
                    store.set_password(self.service, secret, password)
                    if store.get_password(self.service, secret) != password:
                        raise ValueError()
                except Exception:
                    raise ValueError("Unlock your system credential store and try again.") from None
            if not secret:
                raise ValueError("Enter a backup password.")
        changed = (folder, secret, op["complete"]) != (s["folder"], s["secret"], s["complete"])
        self.commit(
            enabled=enabled,
            folder=folder or "",
            hours=op["hours"],
            keep=op["keep"],
            complete=bool(op["complete"]),
            secret=secret,
            fingerprint="" if changed else s["fingerprint"],
            checked=0 if changed else s["checked"],
            error=s["error"] if s["paused"] else "",
        )
        if s["secret"] and secret != s["secret"]:
            try:
                vault().delete_password(self.service, s["secret"])
            except Exception:
                self.commit(error="Remove the previous Lumen backup credential in system settings.")

    def command(self, op, destination=None):
        with self.lock:
            action = op["action"]
            if op.get("preferences"):
                self.prefs = op["preferences"]
            if action == "folder":
                if not destination:
                    raise ValueError("Choose a backup folder.")
                self.selected = str(Path(destination).resolve(strict=True))
                return {"folder": self.selected}
            if action in ("configure", "delete", "now") and self.running:
                raise ValueError("Wait for the current backup to finish.")
            if action == "configure":
                self.configure(op)
            if action in ("read", "delete"):
                item = next((h for h in self.state["history"] if h["id"] == op["id"]), None)
                if not item:
                    raise ValueError("Snapshot unavailable.")
                path = Path(item["folder"]) / item["name"]
                if path.is_symlink() or not path.is_file():
                    raise ValueError("Reconnect the original backup folder.")
                if action == "read":
                    if not 0 <= op["offset"] <= item["size"] or not 0 <= op["length"] <= CHUNK:
                        raise ValueError("Invalid snapshot range.")
                    with path.open("rb") as stream:
                        stream.seek(op["offset"])
                        return {
                            "data": base64.b64encode(stream.read(min(CHUNK, op["length"]))).decode()
                        }
                if digest(path) != item["checksum"]:
                    raise ValueError("File changed outside Lumen. Remove it manually.")
                path.unlink()
                self.commit(history=[h for h in self.state["history"] if h != item], fingerprint="")
            if action in ("tick", "now", "configure"):
                self.start(action == "now")
            return self.status()

    def start(self, force):
        s = self.state
        if not s["enabled"] or self.running or s["paused"] or not self.prefs:
            return
        if not force and (not self.ready or time.time() < s["checked"] + s["hours"] * 3600):
            return
        if not maintenance.busy.acquire(False):
            if force:
                raise ValueError("Wait for maintenance to finish.")
            return
        self.running = True
        threading.Thread(target=self.run, args=(force,), daemon=True).start()

    def run(self, force):
        try:
            self.snapshot(force)
        except Exception:
            with self.lock:
                self.state["error"] = (
                    "Backup failed. Check the folder, free space and credential store."
                )
                try:
                    self.commit()
                except OSError:
                    pass  # Keep the notification available even when the local disk is full.
        finally:
            with self.lock:
                self.running = False
                maintenance.busy.release()

    def snapshot(self, force):
        s = self.state
        folder = Path(s["folder"])
        if not folder.is_dir() or folder.resolve() != folder:
            raise OSError("Folder unavailable")
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "export"
            with closing(self.engine.raw_connection()) as raw:
                db = raw.driver_connection
                if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    self.verified(False)
                    return
                row = db.execute(
                    "SELECT discrepancies FROM maintenance_state WHERE id=1"
                ).fetchone()
                if row and row[0]:
                    self.verified(False)
                    return
                archive.write(db, source, s["complete"], self.prefs, lambda *_: None)
            fingerprint = content_id(source)
            current = [h for h in s["history"] if h["epoch"] == s["epoch"]]
            if not force and current and fingerprint == s["fingerprint"]:
                last = folder / current[0]["name"]
                if last.is_file() and digest(last) == current[0]["checksum"]:
                    with self.lock:
                        self.commit(checked=time.time(), error="")
                    return
            archive.stage(source, Path(tmp) / "verify.db", lambda *_: None, lambda: False)
            password = None
            if s["secret"]:
                password = vault().get_password(self.service, s["secret"])
                if not password:
                    raise ValueError("Cannot unlock credential")
            stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
            uid = secrets.token_hex(12)
            target = folder / f"{self.prefix}{stamp}-{uid}.lumen"
            checksum = publish(source, target, password)
            entry = dict(
                name=target.name,
                id=uid,
                folder=str(folder),
                size=target.stat().st_size,
                epoch=s["epoch"],
                checksum=checksum,
            )
            with self.lock:
                now = time.time()
                self.commit(
                    last=now,
                    checked=now,
                    history=[entry, *s["history"]],
                    error="",
                    fingerprint=fingerprint,
                )
            # Never prune another ledger's history, manual files or modified copies.
            for old in current[s["keep"] - 1 :]:
                path = Path(old["folder"]) / old["name"]
                if path.is_file() and not path.is_symlink() and digest(path) == old["checksum"]:
                    path.unlink()
                    with self.lock:
                        self.commit(history=[h for h in self.state["history"] if h != old])
