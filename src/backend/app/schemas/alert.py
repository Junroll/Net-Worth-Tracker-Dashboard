from datetime import datetime
from typing import Optional

from pydantic import BaseModel

from app.models.alert import AlertSeverity, AlertType


class AlertBase(BaseModel):
    title: str
    message: str
    type: AlertType
    severity: AlertSeverity = AlertSeverity.info
    asset_id: Optional[int] = None
    read: bool = False


class AlertResponse(AlertBase):
    id: int
    user_id: int
    created_at: datetime

    model_config = {"from_attributes": True}
