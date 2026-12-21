"""Local-only data management through the dashboard transport."""

import logging
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.database import get_db
from app.services import archive, backups, maintenance, snapshots, transfers

router = APIRouter()


class Operation(BaseModel):
    action: Literal[
        "transfer",
        "status",
        "usage",
        "export",
        "preview",
        "restore",
        "delete",
        "optimize",
        "verify",
        "rebuild",
    ]
    step: str = ""
    token: str = ""
    recovery: str = ""
    offset: int = Field(default=0, ge=0)
    size: int = Field(default=0, ge=0)
    complete: bool = False
    file: str = Field(default="", max_length=380000000)
    preferences: dict = Field(default_factory=dict)
    confirm: str = ""


@contextmanager
def exclusive():
    if not maintenance.busy.acquire(blocking=False):
        raise HTTPException(409, "Wait for maintenance to finish.")
    try:
        with maintenance.gate, snapshots.lock:
            yield
    finally:
        maintenance.busy.release()


@router.post("/storage")
def storage(op: Operation, request: Request, db=Depends(get_db)):
    engine = db.get_bind()
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(415, "Use the local dashboard.")
    if op.action == "status":
        return maintenance.status
    if op.action == "usage":
        return {**maintenance.usage(engine), "recoveries": backups.recovery_files(engine)}
    if op.action == "transfer":
        try:
            return transfers.transfer(engine, op, exclusive)
        except archive.BackupError as exc:
            raise HTTPException(409, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(409, "Check disk space and permissions.") from exc
        except ValueError as exc:
            raise HTTPException(422, "Invalid backup chunk.") from exc
    if op.action in ("verify", "optimize", "rebuild"):
        try:
            return maintenance.start(engine, op.action)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
    if op.action == "delete":
        if op.confirm != "DELETE":
            raise HTTPException(422, "Type DELETE to confirm.")
        with exclusive():
            backups.replace(engine)
            maintenance.status = {"running": False}
        return {"deleted": True}
    if op.action == "export":
        try:
            return {"file": backups.export(engine, op.complete, op.preferences)}
        except Exception as exc:
            logging.exception("Backup failed")
            raise HTTPException(
                409, "Export failed. Check ledger integrity and free space."
            ) from exc
    if op.action == "restore" and op.confirm != "RESTORE":
        raise HTTPException(422, "Type RESTORE to confirm.")
    try:
        with backups.staged(op.file) as (stage, info):
            if op.action == "preview":
                return info
            with exclusive():
                info["recovery"] = backups.replace(engine, stage, op.preferences)
                maintenance.status = {"running": False}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            422, "Invalid or incompatible backup, or insufficient disk space. Ledger unchanged."
        ) from exc
    if info["kind"] == "standard":
        try:
            maintenance.start(engine, "backfill")
        except ValueError:
            pass
    else:
        snapshots.pending.schedule()
    return info
