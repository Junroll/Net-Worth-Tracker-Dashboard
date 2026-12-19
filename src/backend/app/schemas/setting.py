from typing import Literal

from pydantic import BaseModel, Field


class Preferences(BaseModel):
    allowDuplicates: bool = True
    alert_balance_threshold: float = Field(default=5, gt=0)
    alert_cooldown_hours: int = Field(default=24, ge=0)
    alert_evaluation_mode: Literal["live", "close"] = "close"


class SettingsUpdate(BaseModel):
    settings: Preferences
