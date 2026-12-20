from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.local import CURRENT_USER_ID, ensure_owner
from app.models.scheduled_task import ScheduledTask
from app.schemas.scheduled_task import TaskCreate, TaskResponse, TaskUpdate

router = APIRouter()


@router.get("/", response_model=List[TaskResponse])
def get_tasks(upcoming: bool = Query(True), limit: int = Query(50), db: Session = Depends(get_db)):
    user_id = CURRENT_USER_ID
    # The legacy endpoint cannot represent templates or per-occurrence state.
    query = db.query(ScheduledTask).filter(
        ScheduledTask.user_id == user_id, ScheduledTask.details.is_(None)
    )
    if upcoming:
        query = query.filter(ScheduledTask.completed.is_(False))
    return query.order_by(ScheduledTask.next_due.asc()).limit(limit).all()


@router.post("/", response_model=TaskResponse)
def create_task(task: TaskCreate, db: Session = Depends(get_db)):
    ensure_owner(db)
    user_id = CURRENT_USER_ID
    new_task = ScheduledTask(**task.model_dump(), user_id=user_id)
    db.add(new_task)
    db.commit()
    db.refresh(new_task)
    return new_task


@router.patch("/{id}", response_model=TaskResponse)
def update_task(id: int, task_update: TaskUpdate, db: Session = Depends(get_db)):
    task = (
        db.query(ScheduledTask)
        .filter(
            ScheduledTask.id == id,
            ScheduledTask.user_id == CURRENT_USER_ID,
            ScheduledTask.details.is_(None),
        )
        .first()
    )
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    update_data = task_update.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(task, key, value)

    db.commit()
    db.refresh(task)
    return task


@router.delete("/{id}")
def delete_task(id: int, db: Session = Depends(get_db)):
    task = (
        db.query(ScheduledTask)
        .filter(
            ScheduledTask.id == id,
            ScheduledTask.user_id == CURRENT_USER_ID,
            ScheduledTask.details.is_(None),
        )
        .first()
    )
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    db.delete(task)
    db.commit()
    return {"status": "deleted"}
