"""HTTP contract for both browser and desktop dashboard clients."""

from contextlib import contextmanager

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.database import get_db
from app.schemas.dashboard import Command
from app.services import constellations, dashboard_commands, goal_tracking, planner
from app.services.dashboard import quote_version, snapshot
from app.services.fx import RateQuery, rates
from app.services.snapshots import pending

router = APIRouter()


@contextmanager
def write_transaction(db):
    try:
        yield
        db.commit()
        pending.schedule()
    except Exception:
        db.rollback()
        raise


@router.get("")
def read(db: Session = Depends(get_db), since_quotes: str | None = None):
    version = quote_version(db)
    if since_quotes == version:
        return Response(status_code=204)
    return {**snapshot(db), "quoteVersion": version}


@router.post("")
def write(c: Command, bg: BackgroundTasks, db: Session = Depends(get_db)):
    with write_transaction(db):
        return {"key": dashboard_commands.apply(db, c, bg)}


@router.post("/goals")
def update_goal(c: goal_tracking.GoalCommand, db: Session = Depends(get_db)):
    try:
        with write_transaction(db):
            return dashboard_commands.change_goal(db, c)
    except StaleDataError as exc:
        raise HTTPException(409, "Goal changed. Refresh and try again.") from exc


@router.post("/constellations")
def update_map(c: constellations.MapCommand, db: Session = Depends(get_db)):
    try:
        with write_transaction(db):
            return dashboard_commands.change_map(db, c)
    except (IntegrityError, StaleDataError) as exc:
        raise HTTPException(409, "Map changed. Reload and retry.") from exc


@router.post("/rates")
def exchange_rates(q: RateQuery, db: Session = Depends(get_db)):
    return rates(db, q)


@router.post("/planner")
def update_planner(plan: planner.Planner, db: Session = Depends(get_db)):
    with db.begin():
        return planner.save(db, plan)
