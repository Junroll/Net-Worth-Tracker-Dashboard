"""Income schedules share the backup-safe task table but have independent lifecycles."""

from calendar import monthrange
from datetime import date, datetime, time, timedelta
from uuid import uuid4

from app.local import CURRENT_USER_ID, require
from app.models.scheduled_task import RecurrenceType, ScheduledTask
from app.schemas.dashboard import Command
from app.services import buckets, postings, tasks
from app.services.books import today
from app.services.dashboard import can_classify
from app.services.portfolio import CASH

MONTHS = {"Monthly": 1, "Quarterly": 3, "Semiannually": 6, "Annually": 12}


def schedules(db):
    return [r for r in tasks.owned(db) if (r.details or {}).get("incomeId")]


def serialize(row):
    fields = dict(row.details)
    return dict(
        fields,
        id=fields.pop("incomeId"),
        source=row.title,
        amount=row.amount,
        date=row.next_due.date().isoformat(),
    )


def advance(row):
    d = row.next_due.date()
    repeat = row.details["repeat"]
    if repeat in ("Weekly", "Biweekly"):
        d += timedelta(weeks=1 if repeat == "Weekly" else 2)
    else:
        year, month = divmod(d.year * 12 + d.month - 1 + MONTHS[repeat], 12)
        d = date(year, month + 1, min(row.details["anchor"], monthrange(year, month + 1)[1]))
    row.next_due = datetime.combine(d, time.min)


def save(db, row, data, rows, state, parents, groups):
    require(data and data.type in postings.EARNED, "Choose an income type.")
    require(not (data.variable and data.auto), "Variable income requires confirmation.")
    if data.ended:
        require(
            not row and not data.auto and date(1900, 1, 1) <= data.date <= today(),
            "Choose an end date no later than today.",
        )
    key = data.account
    meta = state.get(key, {})
    require(
        key in parents
        and not parents[key].portfolio
        and groups[key][0].category in CASH
        and (data.ended or not meta.get("closed")),
        "Choose an active cash account.",
    )
    names = postings.source_groups(state)
    for other in rows:
        names.setdefault(other.title.lower(), (other.title, []))
    source = postings.income_source(names, data.type, data.source)
    require(source, "Enter an income source.")
    old = row.details if row else {}
    unchanged = row and not old.get("endedOn") and data.date == row.next_due.date()
    require(
        data.ended
        or (
            (unchanged or data.date >= today())
            and str(data.date) > old.get("endedOn", "")
            and data.date.year < 9998
            and str(data.date) >= meta.get("start", "")
            and str(data.date) > old.get("last", "")
        ),
        "Choose a valid next deposit date.",
    )
    for other in rows:
        require(
            other is row
            or other.details.get("endedOn")
            or other.title != source
            or other.details["account"] != key
            or other.next_due.date() != data.date
            or other.amount != float(data.amount)
            or other.details["type"] != data.type,
            "A matching deposit is already scheduled.",
        )
    if not row:
        row = ScheduledTask(user_id=CURRENT_USER_ID, recurrence=RecurrenceType.ONE_TIME)
        db.add(row)
    row.title = source
    row.next_due = datetime.combine(data.date, time.min)
    row.amount = float(data.amount)
    row.asset_id = groups[key][0].id
    row.details = {
        **old,
        "incomeId": old.get("incomeId") or uuid4().hex,
        "account": key,
        "type": data.type,
        "repeat": data.repeat,
        "paused": old.get("paused", False),
        "auto": data.auto,
        "variable": data.variable,
        "anchor": old["anchor"] if unchanged and data.repeat == old["repeat"] else data.date.day,
    }
    if data.ended:
        row.details["endedOn"] = str(data.date)
    else:
        row.details.pop("endedOn", None)
    return row


def deposit(db, row, state, groups, actual=None):
    fields = row.details
    key = fields["account"]
    day = row.next_due.date()
    require(
        not fields.get("endedOn")
        and not fields["paused"]
        and day <= today()
        and str(day) > fields.get("last", ""),
        "This deposit is not due.",
    )
    require(
        key in groups
        and not state.get(key, {}).get("closed")
        and str(day) >= state.get(key, {}).get("start", ""),
        "Check the deposit account.",
    )
    amount = actual if fields["variable"] else row.amount
    require(amount, "Enter the actual amount received.")
    command = Command(op="transaction", key=key, day=day, amount=amount, type=fields["type"])
    tx = postings.record_cash(db, command, groups[key], state, groups, day)
    state[f"tx{tx.id}"] = {"source": row.title, "type": command.type, "orbitId": fields["incomeId"]}
    row.details = {**fields, "last": str(day)}
    advance(row)


def link_history(db, command, state, rows):
    keys = command.keys + command.unlinkKeys
    require(0 < len(keys) <= 500, "Choose between 1 and 500 transactions.")
    active = {r.details["incomeId"] for r in rows}
    unlink = set(command.unlinkKeys)
    for tx in postings.selected_transactions(db, keys):
        tag = f"tx{tx.id}"
        info = dict(state.get(tag, {}))
        require(
            not info.get("hidden")
            and info.get("type") in postings.EARNED
            and tx.date <= today()
            and can_classify(tx, tx.ledger_item),
            "Choose recorded income transactions.",
        )
        if f"t{tx.id}" in unlink:
            require(info.get("orbitId") == command.scheduleId, "Income link changed. Reload it.")
            info.pop("orbitId")
        else:
            require(info.get("orbitId") not in active, "Income already linked to a schedule.")
            info["orbitId"] = command.scheduleId
        state[tag] = info


def apply(db, command, state, parents, groups):
    # The caller reserves the SQLite writer before loading dates. Posting and advancing
    # commit together, so a stale notification or a second startup cannot post twice.
    rows = schedules(db)
    row = next((r for r in rows if r.details["incomeId"] == command.scheduleId), None)
    op = command.op
    if op != "process_orbits" and (command.scheduleId or op != "save_orbit"):
        require(row and row.next_due.date() == command.expected, "Schedule changed. Reload it.")
    if op == "link_orbit":
        link_history(db, command, state, rows)
        return
    if op == "end_orbit":
        require(not row.details.get("endedOn"), "This schedule has already ended.")
        require(date(1900, 1, 1) <= command.day <= today(), "Choose today or an earlier date.")
        row.details = {**row.details, "endedOn": str(command.day), "auto": False, "paused": False}
        return
    if op == "reactivate_orbit":
        require(row.details.get("endedOn"), "Only ended schedules can be reactivated.")
    elif row and row.details.get("endedOn") and op != "delete_orbit":
        require(False, "Reactivate this schedule first.")
    if op in ("save_orbit", "reactivate_orbit"):
        row = save(db, row, command.schedule, rows, state, parents, groups)
    elif op == "delete_orbit":
        db.delete(row)
        return
    elif op == "pause_orbit":
        row.details = {**row.details, "paused": command.paused}
        while not command.paused and row.next_due.date() < today():
            advance(row)
    elif op == "skip_orbit":
        advance(row)
        return
    elif op == "record_orbit":
        deposit(db, row, state, groups, command.actual)
        buckets.validate_accounts(db, state, groups, {row.details["account"]})
        return
    changed = set()
    for schedule in rows if op == "process_orbits" else [row]:
        fields = schedule.details
        if (
            not fields.get("endedOn")
            and fields["auto"]
            and not fields["paused"]
            and not fields["variable"]
        ):
            while schedule.next_due.date() <= today():
                deposit(db, schedule, state, groups)
                changed.add(fields["account"])
    if changed:
        buckets.validate_accounts(db, state, groups, changed)
