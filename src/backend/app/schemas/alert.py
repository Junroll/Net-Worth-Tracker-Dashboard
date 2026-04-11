from pydantic import BaseModel
from typing import Optional
from datetime import datetime
from app.models.alert import AlertType, AlertSeverity

class AlertBase(BaseModel):
    title: str
    message: str
    type: AlertType
    severity: AlertSeverity = AlertSeverity.info
    asset_id: Optional[int] = None
    read: bool = False

class AlertCreate(AlertBase):
    pass

class AlertResponse(AlertBase):
    id: int
    user_id: int
    created_at: datetime
    
    class Config:
        from_attributes = True
