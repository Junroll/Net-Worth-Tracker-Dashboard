"""Dated asset, debt and credit card events, including linked cash movements."""

from uuid import uuid4

from app.local import require
from app.models.ledger import LedgerItemType as Kind
from app.models.transaction import TradeType
from app.schemas.dashboard import Command
from app.services.books import decimal
from app.services.holdings import cash_item
from app.services.portfolio import MARKETS
from app.services.transactions import record


def revalue(item, events):
    attrs = item.attributes or {}
    opening = attrs.get("lumen_opening", item.value)
    value = decimal(opening)
    remaining = {}
    for e in sorted(events, key=lambda x: x["date"]):
        amt = decimal(e["amount"])
        if e["type"] == "Statement":
            remaining[e["key"]] = amt
        elif e.get("statement"):
            ref = e["statement"]
            require(
                ref in remaining and amt <= remaining[ref],
                "Check the statement date and remaining amount.",
            )
            remaining[ref] -= amt
        if e["type"] == "Valuation":
            value = amt
        elif e["type"] in ("Statement", "Charge", "Borrow"):
            value += amt
        else:
            value -= amt
        require(value >= 0, "This change would leave a negative balance on " + e["date"])
    item.attributes = {**attrs, "lumen_opening": opening, "lumen_events": events}
    item.value = float(value)


def link_payment(items, command: Command):
    require(len(items) == 1 and items[0].category == Kind.CREDIT_CARD, "Choose a credit card.")
    item = items[0]
    events = [dict(e) for e in (item.attributes or {}).get("lumen_events", [])]
    payment = next(
        (e for e in events if e["key"] == command.payment and e["type"] == "Payment"), None
    )
    require(payment, "Payment unavailable.")
    if command.statement:
        payment["statement"] = command.statement
    else:
        payment.pop("statement", None)
    revalue(item, events)


def record_event(db, command: Command, items, state, by_key, day, fund):
    require(len(items) == 1 and items[0].category not in MARKETS, "Invalid account type.")
    item = items[0]
    if item.category == Kind.CREDIT_CARD:
        require(
            command.type in {"Statement", "Charge", "Payment", "Valuation"},
            "Invalid card transaction.",
        )
    else:
        require(
            command.type
            in (
                {"Charge", "Borrow", "Payment", "Valuation"}
                if item.is_liability
                else {"Repayment", "Valuation"}
            ),
            "Invalid balance change.",
        )
    e = dict(
        type=command.type,
        amount=float(command.amount),
        date=str(day),
        note=command.note,
        key="m" + uuid4().hex,
    )
    if command.statement:
        require(
            item.category == Kind.CREDIT_CARD and command.type == "Payment",
            "Choose a card payment.",
        )
        e["statement"] = command.statement
    if command.other and command.type in ("Payment", "Repayment"):
        side = record(
            db,
            cash_item(by_key[command.other]),
            TradeType.WITHDRAW if command.type == "Payment" else TradeType.DEPOSIT,
            command.amount,
            1,
            day,
        )
        e.update(cashTx=side.id, funding=fund)
        state["tx" + str(side.id)] = {"hidden": e["key"]}
    revalue(item, [*(item.attributes or {}).get("lumen_events", []), e])
