from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.local import CURRENT_USER_ID
from app.models.alert import Alert, AlertType
from app.schemas.alert import AlertResponse

router = APIRouter()


@router.get("/", response_model=List[AlertResponse])
def get_alerts(
    limit: int = Query(50, le=100), since: Optional[datetime] = None, db: Session = Depends(get_db)
):
    user_id = CURRENT_USER_ID
    query = db.query(Alert).filter(Alert.user_id == user_id, Alert.type.in_(list(AlertType)))
    if since:
        query = query.filter(Alert.created_at >= since)
    return query.order_by(Alert.created_at.desc()).limit(limit).all()


@router.post("/evaluate", response_model=dict)
def manual_evaluate(db: Session = Depends(get_db)):
    from app.services.alert_engine import evaluate_alerts

    evaluate_alerts(db)
    return {"status": "success"}


@router.patch("/{id}", response_model=AlertResponse)
def mark_alert_read(id: int, db: Session = Depends(get_db)):
    alert = db.query(Alert).filter(Alert.id == id, Alert.user_id == CURRENT_USER_ID).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.read = True
    db.commit()
    db.refresh(alert)
    return alert


@router.delete("/{id}")
def dismiss_alert(id: int, db: Session = Depends(get_db)):
    alert = db.query(Alert).filter(Alert.id == id, Alert.user_id == CURRENT_USER_ID).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    db.delete(alert)
    db.commit()
    return {"status": "deleted"}
