"""Persistence for task drafts, templates and independently completed occurrences."""

from datetime import datetime, time

from app.database import reserve_write
from app.local import CURRENT_USER_ID, require
from app.models.scheduled_task import RecurrenceType, ScheduledTask
from app.schemas.task_change import TaskChange

REPEATS = {
    "Never": RecurrenceType.ONE_TIME,
    "Monthly": RecurrenceType.MONTHLY,
    "Weekly": RecurrenceType.WEEKLY,
    "Quarterly": RecurrenceType.QUARTERLY,
    "Annually": RecurrenceType.YEARLY,
}


def owned(db):
    return db.query(ScheduledTask).filter_by(user_id=CURRENT_USER_ID)


def rows(db, groups):
    keys = {item.id: key for key, holdings in groups.items() for item in holdings}
    for row in owned(db).order_by(ScheduledTask.next_due, ScheduledTask.id):
        fields = row.details or {}
        if fields.get("incomeId"):
            continue
        yield {
            "account": keys.get(row.asset_id, ""),
            "repeat": next((k for k, v in REPEATS.items() if v == row.recurrence), "Never"),
            **fields,
            "id": row.id,
            "title": row.title,
            "date": row.next_due.date().isoformat(),
            "notes": row.description or "",
            "amount": row.amount or 0,
            "done": row.completed,
        }


def guard_removal(db, key=None, *, holding_id=None):
    """A missing key means the legacy route is clearing the entire ledger."""
    reserve_write(db)
    for row in owned(db):
        fields = row.details or {}
        links = (fields.get("account"), fields.get("other"))
        linked = key in links if key is not None else any(links) or row.asset_id is not None
        require(
            not linked and (holding_id is None or row.asset_id != holding_id),
            "This account has linked tasks or templates. Unlink them or archive the account.",
        )


def save(db, data: TaskChange, groups, delete=False):
    row = owned(db).filter_by(id=data.id).first() if data.id else None
    require(not data.id or row, "Task unavailable.")
    previous = row.details or {} if row else {}
    require(not previous.get("incomeId"), "Task unavailable.")
    require(previous.get("revision", 0) == data.revision, "Task changed. Refresh and retry.")
    if delete and not data.preset:
        require(row, "Task unavailable.")
        db.delete(row)
        return
    if data.preset:
        require(data.template, "Expected a template.")
        if not row:
            require(
                not any((r.details or {}).get("preset") == data.preset for r in owned(db)),
                "Template changed. Refresh and retry.",
            )
    if delete:
        data.account = data.other = ""
    else:
        for key in (data.account, data.other):
            require(not key or key in groups, "Linked account unavailable.")
        require(data.template or data.action == "Reminder" or data.account, "Choose an account.")
        if data.action == "Transfer" and not data.template:
            require(data.other and data.other != data.account, "Choose another destination.")
    if not row:
        row = ScheduledTask(user_id=CURRENT_USER_ID)
        db.add(row)
    row.title = data.title
    row.next_due = datetime.combine(data.date, time.min)
    row.description = data.notes
    row.amount = float(data.amount)
    row.completed = data.done
    row.recurrence = REPEATS.get(data.repeat, RecurrenceType.ONE_TIME)
    holdings = groups.get(data.account, [])
    row.asset_id = holdings[0].id if holdings else None
    fields = data.model_dump(
        mode="json", exclude={"id", "title", "date", "notes", "amount", "done", "nextDate"}
    )
    fields.update(
        revision=data.revision + 1, hidden=delete, advanced=previous.get("advanced", False)
    )
    # The client computes the date using the portable calendar rules. Both writes
    # share the caller's transaction. Reopening history cannot fork a schedule.
    if data.nextDate and not fields["advanced"]:
        require(
            data.done
            and not data.template
            and data.repeat != "Never"
            and data.nextDate > data.date,
            "Invalid next occurrence.",
        )
        fields["advanced"] = True
        successor = data.model_copy(
            update={
                "id": 0,
                "revision": 0,
                "date": data.nextDate,
                "nextDate": None,
                "done": False,
                "skipped": False,
                "anchor": data.anchor or data.date.day,
                "checks": [c.model_copy(update={"done": False}) for c in data.checks],
            }
        )
        save(db, successor, groups)
    row.details = fields
