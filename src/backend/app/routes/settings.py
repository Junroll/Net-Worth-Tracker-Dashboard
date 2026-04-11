from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.setting import UserSettings
from pydantic import BaseModel
from typing import Dict, Any

router = APIRouter()

# For now, hardcoding user_id=1 as per other routes
CURRENT_USER_ID = 1

class SettingsUpdate(BaseModel):
    settings: Dict[str, Any]

@router.get("/")
def get_user_settings(db: Session = Depends(get_db)):
    settings_record = db.query(UserSettings).filter(UserSettings.user_id == CURRENT_USER_ID).first()
    if not settings_record:
        # Return empty config if no record exists yet
        return {}
    return settings_record.config

@router.post("/")
def update_user_settings(update: SettingsUpdate, db: Session = Depends(get_db)):
    settings_record = db.query(UserSettings).filter(UserSettings.user_id == CURRENT_USER_ID).first()
    
    if not settings_record:
        settings_record = UserSettings(user_id=CURRENT_USER_ID, config=update.settings)
        db.add(settings_record)
    else:
        # Merge new settings into existing config
        new_config = {**settings_record.config, **update.settings}
        settings_record.config = new_config
        
    db.commit()
    db.refresh(settings_record)
    return settings_record.config
