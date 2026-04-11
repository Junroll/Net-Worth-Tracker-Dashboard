from pydantic import BaseModel
from typing import List, Dict, Any

class SettingBase(BaseModel):
    key: str
    value: str

class SettingCreate(SettingBase):
    pass

class SettingResponse(SettingBase):
    id: int
    user_id: int

    class Config:
        from_attributes = True

class BulkSettingsUpdate(BaseModel):
    settings: Dict[str, Any] # Dynamic key-value pairs
