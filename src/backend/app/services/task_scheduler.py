import datetime
from sqlalchemy.orm import Session
from app.models.scheduled_task import ScheduledTask, RecurrenceType
import calendar

def advance_date_by_recurrence(date: datetime.datetime, recurrence: str):
    if recurrence == RecurrenceType.WEEKLY.value:
        return date + datetime.timedelta(days=7)
    elif recurrence == RecurrenceType.MONTHLY.value:
        month = date.month
        year = date.year
        if month == 12:
            return date.replace(year=year+1, month=1)
        else:
            try:
                return date.replace(month=month+1)
            except ValueError:
                last_day = calendar.monthrange(year, month+1)[1]
                return date.replace(month=month+1, day=last_day)
    elif recurrence == RecurrenceType.QUARTERLY.value:
        month = (date.month + 3)
        year = date.year + ((month - 1) // 12)
        month = ((month - 1) % 12) + 1
        try:
            return date.replace(year=year, month=month)
        except ValueError:
            last_day = calendar.monthrange(year, month)[1]
            return date.replace(year=year, month=month, day=last_day)
    elif recurrence == RecurrenceType.YEARLY.value:
        try:
            return date.replace(year=date.year + 1)
        except ValueError:
            return date.replace(year=date.year + 1, day=28)
    return date

def advance_completed_tasks(db: Session):
    now = datetime.datetime.now(datetime.timezone.utc)
    tasks = db.query(ScheduledTask).filter(
        ScheduledTask.details.is_(None),  # Only legacy schedules advance in place.
        ScheduledTask.completed == True,
        ScheduledTask.recurrence != RecurrenceType.ONE_TIME
    ).all()
    
    for task in tasks:
        # SQLite returns naive datetimes even with timezone=True. Stored due dates are UTC.
        if task.next_due.tzinfo is None:
            task.next_due = task.next_due.replace(tzinfo=datetime.timezone.utc)
        if task.next_due <= now:
            next_date = task.next_due
            
            while next_date <= now:
                next_date = advance_date_by_recurrence(next_date, task.recurrence)
                    
            task.next_due = next_date
            task.completed = False
            
    db.commit()
