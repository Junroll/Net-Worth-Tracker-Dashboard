from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.local import CURRENT_USER_ID, ensure_owner
from app.models.setting import UserSettings
from app.schemas.setting import Preferences, SettingsUpdate

router = APIRouter()


def public_settings(config):
    return {key: value for key, value in config.items() if key in Preferences.model_fields}


@router.get("/")
def get_user_settings(db: Session = Depends(get_db)):
    record = db.query(UserSettings).filter_by(user_id=CURRENT_USER_ID).first()
    return public_settings(record.config) if record else {}


@router.post("/")
def update_user_settings(update: SettingsUpdate, db: Session = Depends(get_db)):
    ensure_owner(db)
    record = db.query(UserSettings).filter_by(user_id=CURRENT_USER_ID).first()
    if not record:
        record = UserSettings(user_id=CURRENT_USER_ID, config={})
        db.add(record)
    config = public_settings(record.config)
    if "dashboard" in record.config:
        config["dashboard"] = record.config["dashboard"]
    config.update(update.settings.model_dump(exclude_unset=True))
    if "last_market_eval_date" in record.config:
        config["last_market_eval_date"] = record.config["last_market_eval_date"]
    record.config = config
    db.commit()
    return public_settings(config)
