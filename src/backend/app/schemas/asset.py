from pydantic import BaseModel
from typing import Optional
from datetime import datetime
from ..models.asset import AssetType

class AssetBase(BaseModel):
    name: str
    ticker: Optional[str] = None
    type: AssetType = AssetType.OTHER
    holdings: float = 0.0
    price_per_unit: float = 0.0 # mostly for cash or manual entry assets

class AssetCreate(AssetBase):
    pass

class AssetUpdate(BaseModel):
    name: Optional[str] = None
    ticker: Optional[str] = None
    type: Optional[AssetType] = None
    holdings: Optional[float] = None
    price_per_unit: Optional[float] = None
    
class AssetResponse(AssetBase):
    id: int
    user_id: int
    updated_at: datetime

    class Config:
        from_attributes = True
