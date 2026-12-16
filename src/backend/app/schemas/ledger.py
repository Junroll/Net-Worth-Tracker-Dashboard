from datetime import datetime
from decimal import Decimal
from typing import Any, Dict, Literal, Optional, Union

from pydantic import BaseModel, Field

from ..models.ledger import LedgerItemType


# === Shared Base Attributes ===
class LedgerItemBase(BaseModel):
    name: str
    value: float = Field(
        ge=0, allow_inf_nan=False, description="Absolute value of the item. Always positive."
    )


# === Specific Attribute Schemas (The JSON Payload) ===
class CashAttributes(BaseModel):
    type: Literal[LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS] = (
        LedgerItemType.CASH_CHECKING
    )
    institution: Optional[str] = None
    apy: Optional[float] = None
    date_purchased: Optional[str] = None


class RealEstateAttributes(BaseModel):
    type: Literal[LedgerItemType.REAL_ESTATE] = LedgerItemType.REAL_ESTATE
    address: str
    property_tax_annual: Optional[float] = None
    date_purchased: Optional[str] = None


class EquityAttributes(BaseModel):
    type: Literal[LedgerItemType.EQUITY] = LedgerItemType.EQUITY
    ticker: str
    purchase_price: Decimal = Field(ge=0, max_digits=28)
    holdings: Decimal = Field(gt=0, max_digits=28)
    date_purchased: str
    account_id: Optional[int] = None


class CryptoAttributes(BaseModel):
    type: Literal[LedgerItemType.CRYPTO] = LedgerItemType.CRYPTO
    ticker: str
    purchase_price: Decimal = Field(ge=0, max_digits=28)
    holdings: Decimal = Field(gt=0, max_digits=28)
    date_purchased: str
    account_id: Optional[int] = None


class MortgageAttributes(BaseModel):
    type: Literal[LedgerItemType.MORTGAGE] = LedgerItemType.MORTGAGE
    interest_rate: float
    original_loan_amount: float
    monthly_payment: Optional[float] = None
    date_purchased: Optional[str] = None


class CreditCardAttributes(BaseModel):
    type: Literal[LedgerItemType.CREDIT_CARD] = LedgerItemType.CREDIT_CARD
    interest_rate_apr: float
    monthly_payment: Optional[float] = None
    date_purchased: Optional[str] = None


class AutoLoanAttributes(BaseModel):
    type: Literal[LedgerItemType.AUTO_LOAN] = LedgerItemType.AUTO_LOAN
    interest_rate: float
    original_loan_amount: float
    monthly_payment: Optional[float] = None
    date_purchased: Optional[str] = None


class CustomAttributes(BaseModel):
    type: Literal[LedgerItemType.CUSTOM_ASSET, LedgerItemType.CUSTOM_LIABILITY] = (
        LedgerItemType.CUSTOM_ASSET
    )
    metadata: Dict[str, Any] = Field(
        default_factory=dict, description="Arbitrary custom attributes."
    )
    date_purchased: Optional[str] = None


# === API Request Schemas (The Discrimination Wrapper) ===
LedgerAttributesUnion = Union[
    CashAttributes,
    RealEstateAttributes,
    EquityAttributes,
    CryptoAttributes,
    MortgageAttributes,
    CreditCardAttributes,
    AutoLoanAttributes,
    CustomAttributes,
]


class LedgerItemCreate(LedgerItemBase):
    funding_id: int | None = None
    is_liability: bool
    attributes: LedgerAttributesUnion = Field(discriminator="type")


class LedgerItemUpdate(BaseModel):
    name: str | None = None
    value: float | None = Field(
        default=None, ge=0, description="Absolute value of the item. Always positive."
    )
    is_liability: bool | None = None
    attributes: LedgerAttributesUnion | None = Field(default=None, discriminator="type")


class LedgerItemResponse(LedgerItemBase):
    id: int
    user_id: int
    category: LedgerItemType
    is_liability: bool
    attributes: Optional[Dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
