from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, StrictInt

from app.schemas.task_change import TaskChange
from app.services.books import today


class IncomeSchedule(BaseModel):
    account: str
    source: str = Field(min_length=1, max_length=100)
    type: str
    amount: Decimal = Field(gt=0, le=10**12, decimal_places=2)
    repeat: Literal["Weekly", "Biweekly", "Monthly", "Quarterly", "Semiannually", "Annually"]
    auto: bool = False
    variable: bool = False
    ended: bool = False
    date: date


class Command(BaseModel):
    op: Literal[
        "bucket",
        "create",
        "edit",
        "confirm",
        "transaction",
        "classify",
        "rename_source",
        "link_payment",
        "delete",
        "delete_account",
        "archive_account",
        "goal",
        "task",
        "link_orbit", "end_orbit", "reactivate_orbit",
        "save_orbit", "pause_orbit", "skip_orbit", "delete_orbit", "record_orbit", "process_orbits",
        "save_task",
        "delete_task",
        "complete",
    ]
    key: str = ""
    unlinkKeys: list[str] = Field(default_factory=list, max_length=500)
    keys: list[str] = Field(default_factory=list, max_length=500)
    source: str | None = Field(None, max_length=100)
    from_source: str = Field("", alias="from", max_length=100)
    to: str = Field("", max_length=100)
    merge: bool = False
    other: str = ""
    name: str = Field("", max_length=100)
    type: str = ""
    currency: str = Field("USD", pattern=r"^[A-Z]{3}$")
    received: Decimal | None = Field(None, gt=0, le=10**12, decimal_places=2)
    bank: str = Field("", max_length=100)
    customLabel: str = Field("", max_length=60)
    apyEffective: date | None = None
    apy: float | None = Field(None, ge=0, allow_inf_nan=False)
    include: bool = True
    visible: bool = True
    remind: int = Field(30, ge=0, le=3650)
    closed: bool = False
    day: date = Field(default_factory=today)
    amount: Decimal = Field(Decimal(0), ge=0, le=10**12, decimal_places=2)
    stocks: dict[str, tuple[Decimal, Decimal]] = Field(default_factory=dict)
    symbol: str = ""
    units: Decimal = Field(Decimal(0), ge=0, le=10**12)
    price: Decimal = Field(Decimal(0), ge=0, le=10**12)
    statement: str = ""
    payment: str = ""
    note: str = Field("", max_length=200)
    internal: bool = False
    schedule: IncomeSchedule | None = None
    scheduleId: str = ""
    expected: date | None = None
    actual: Decimal | None = Field(None, gt=0, le=10**12, decimal_places=2)
    paused: bool = False
    draft: TaskChange | None = None
    task: int = 0
    completed: bool = False
    action: str = ""
    bucket: int = 0
    position: int = Field(0, ge=0)
    origin: int = 0
    target: int = 0
    icon: str = "wallet"
    color: str = Field("#b49aff", pattern=r"^#[a-fA-F0-9]{6}$")
    parts: list[tuple[StrictInt, StrictInt]] = Field(default_factory=list)
    otherParts: list[tuple[StrictInt, StrictInt]] = Field(default_factory=list)
