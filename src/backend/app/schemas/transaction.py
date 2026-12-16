from datetime import date as Day
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from ..models.transaction import TradeType


class TransactionCreate(BaseModel):
    ledger_item_id: int
    trade_type: TradeType
    shares: Decimal = Field(gt=0, max_digits=28)
    price: Decimal = Field(ge=0, max_digits=28)
    date: Day
    funding_id: int | None = None

    @field_validator("date", mode="before")
    @classmethod
    def written_date(cls, value):
        if isinstance(value, str):
            return datetime.fromisoformat(value).date()
        return value


class TransactionResponse(BaseModel):
    id: int
    ledger_item_id: int
    trade_type: TradeType
    shares: float
    price: float
    date: Day
    running_balance: float | None = None
    link_id: str | None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}
