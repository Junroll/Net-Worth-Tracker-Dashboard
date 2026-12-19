"""One caller-owned transaction per dashboard command, including dependent writes."""

from datetime import datetime, time

from fastapi import BackgroundTasks

from app.local import CURRENT_USER_ID, require
from app.models.goal import Goal, GoalTracking, GoalType, TermLength
from app.models.scheduled_task import RecurrenceType, ScheduledTask
from app.models.user import User
from app.schemas.dashboard import Command
from app.services import accounts, balance_events, buckets, constellations, goal_tracking, postings
from app.services.books import today
from app.services.dashboard import groups, save_settings, settings


def ensure_owner(db):
    # Initialize only an empty local owner on the first explicit write.
    if not db.get(User, CURRENT_USER_ID):
        db.add(User(id=CURRENT_USER_ID))
        db.flush()


def change_goal(db, command: goal_tracking.GoalCommand):
    ensure_owner(db)
    _, state = settings(db)
    _, accounts_by_key = groups(db)
    goal_id = goal_tracking.change(db, command, CURRENT_USER_ID, accounts_by_key, state)
    if command.action == "delete":
        constellations.detach(db, CURRENT_USER_ID, goal_id)
    db.flush()
    tracked = db.get(GoalTracking, goal_id) if command.action != "delete" else None
    revision = tracked.revision if tracked else 0
    first = tracked.data.get("first") if tracked else None
    return {"id": goal_id, "revision": revision, "first": first}


def change_map(db, command: constellations.MapCommand):
    ensure_owner(db)
    _, state = settings(db)
    _, accounts_by_key = groups(db)
    return {"revision": constellations.save(db, CURRENT_USER_ID, command, accounts_by_key, state)}


def apply(db, command: Command, background_tasks: BackgroundTasks):
    ensure_owner(db)
    row, state = settings(db)
    parents, by_key = groups(db)
    key = command.key
    if command.op not in ("create", "classify", "delete", "task", "complete"):
        require(key in by_key, "Account unavailable. Refresh the dashboard.")
    items = by_key.get(key, [])
    meta = dict(state.get(key, {}))
    if command.op in ("create", "edit", "task", "goal"):
        require(command.name.strip(), "Enter a name.")
    if command.op == "bucket":
        if command.action == "delete" and command.bucket:
            goal_tracking.guard_removal(db, CURRENT_USER_ID, by_key, key, command.bucket)
        buckets.change(db, state, items, command)
    elif command.op == "link_payment":
        balance_events.link_payment(items, command)
    elif command.op == "classify":
        postings.classify(db, state, command)
    elif command.op == "delete":
        postings.erase(db, state, by_key, key)
    elif command.op == "delete_account":
        goal_tracking.guard_removal(db, CURRENT_USER_ID, by_key, key)
        accounts.erase_account(db, state, key, items, parents.get(key))
    elif command.op == "task":
        db.add(
            ScheduledTask(
                title=command.name,
                user_id=CURRENT_USER_ID,
                recurrence=RecurrenceType.ONE_TIME,
                next_due=datetime.combine(command.day, time.min),
            )
        )
    elif command.op == "complete":
        task = db.query(ScheduledTask).filter_by(user_id=CURRENT_USER_ID, id=command.task).first()
        require(task, "Task unavailable.")
        task.completed = command.completed
    elif command.op == "goal":
        require(items and command.amount > 0, "Choose a funded account and a positive target.")
        db.add(
            Goal(
                user_id=CURRENT_USER_ID,
                title=command.name,
                goal_type=GoalType.TARGET_BALANCE,
                term_length=TermLength.LONG_TERM,
                target_amount=float(command.amount),
                target_date=datetime.combine(command.day, time.min),
                linked_item_id=items[0].id,
            )
        )
    elif command.op in ("create", "edit"):
        key = accounts.save_account(db, command, background_tasks, state, parents, items)
    elif command.op == "archive_account":
        state[key] = {
            **meta,
            "closed": (meta.get("closed") or str(today())) if command.closed else None,
        }
    elif command.op == "confirm":
        state[key] = {**meta, "checked": str(today())}
    elif command.op == "transaction":
        postings.post(db, command, background_tasks, state, parents, by_key)
    else:
        raise ValueError("Unhandled dashboard operation")
    if command.op in ("delete", "classify", "transaction"):
        buckets.validate_accounts(
            db, state, by_key, {key, command.other} if command.op == "transaction" else by_key
        )
    save_settings(db, row, state)
    return key
