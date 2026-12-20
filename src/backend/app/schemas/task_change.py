from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Check(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    done: bool = False


class TaskChange(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: int = Field(0, ge=0)
    revision: int = Field(0, ge=0)
    title: str = Field(min_length=1, max_length=200)
    date: date
    notes: str = Field("", max_length=4000)
    amount: Decimal = Field(Decimal(0), ge=0, le=10**12, decimal_places=2)
    cat: str = Field("General", min_length=1, max_length=40)
    color: str = Field("#a6adc4", pattern=r"^#[a-fA-F0-9]{6}$")
    priority: Literal["Low", "Normal", "High"] = "Normal"
    repeat: Literal[
        "Never", "Daily", "Weekly", "Biweekly", "Monthly", "Quarterly", "Semiannually", "Annually"
    ] = "Never"
    action: Literal[
        "Reminder", "Review balance", "Deposit", "Withdraw", "Buy", "Sell", "Payment", "Transfer"
    ] = "Reminder"
    account: str = ""
    other: str = ""
    symbol: str = Field("", max_length=31)
    checks: list[Check] = Field(default_factory=list, max_length=200)
    template: bool = False
    preset: Literal["", "monthly", "tuition", "taxes", "renewal"] = ""
    paused: bool = False
    done: bool = False
    skipped: bool = False
    anchor: int | None = Field(None, ge=1, le=31)
    nextDate: date | None = None
