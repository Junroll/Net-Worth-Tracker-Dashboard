from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime
from ..models.transaction import TradeType

class TransactionBase(BaseModel):
    trade_type: TradeType
    shares: float = Field(gt=0)
    price: float = Field(ge=0)
    date: datetime

class TransactionCreate(TransactionBase):
    ledger_item_id: int

class TransactionResponse(TransactionBase):
    id: int
    ledger_item_id: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
