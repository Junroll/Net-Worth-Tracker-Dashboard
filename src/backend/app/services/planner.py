"""North Star is stored with the local dashboard, never as a ledger posting."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.database import reserve_write
from app.local import ensure_owner, require

Amount = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Month = Annotated[str, Field(pattern=r"^(19[0-9]{2}|20[0-9]{2}|2100)-(0[1-9]|1[0-2])$")]
Key = Annotated[str, Field(min_length=1, max_length=100)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: Key
    name: str = Field(max_length=100)


class Allocation(Record):
    value: Amount
    percent: bool
    spent: Amount


class Income(Record):
    orbit: Key | None = None
    plan: Amount
    received: Amount


class Budget(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    currency: str = Field(pattern="^[A-Z]{3}$")
    track: bool
    rows: list[Allocation]
    income: list[Income]

    @model_validator(mode="after")
    def unique_sources(self):
        links = [i.orbit for i in self.income if i.orbit]
        if len(links) != len(set(links)):
            raise ValueError("Duplicate schedule in month")
        return self


class Template(Record):
    budget: Budget


class Planner(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0)
    months: dict[Month, Budget]
    templates: list[Template]


def read(state):
    raw = state.get("northStar")
    if raw is None:
        return {"revision": 0, "months": {}, "templates": []}
    return Planner.model_validate(raw).model_dump(exclude_none=True)


def save(db, plan):
    from app.services.dashboard import save_settings, settings

    reserve_write(db)
    ensure_owner(db)
    row, state = settings(db)
    require(
        plan.revision == state.get("northStar", {}).get("revision", 0),
        "Budget changed elsewhere. Reload before editing.",
    )
    state["northStar"] = {**plan.model_dump(exclude_none=True), "revision": plan.revision + 1}
    save_settings(db, row, state)
    return {"revision": plan.revision + 1}
