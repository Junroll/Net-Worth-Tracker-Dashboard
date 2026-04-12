from sqlalchemy.orm import Session
from app.routes.tasks import get_tasks, create_task, update_task, delete_task
from app.schemas.scheduled_task import TaskCreate, TaskUpdate
from app.models.scheduled_task import ScheduledTask
import logging

logger = logging.getLogger(__name__)

def handle_get_tasks(arguments: dict, db: Session):
    """Retrieves a list of tasks and bills."""
    show_completed = arguments.get("show_completed", False)
    limit = int(arguments.get("limit", 20))
    
    # Using the existing service logic
    return get_tasks(upcoming=not show_completed, limit=limit, db=db)

import re
from datetime import datetime, timedelta

def parse_due_date(date_str: str) -> datetime:
    """Attempts to parse natural language or ISO dates into a valid datetime object."""
    if not date_str:
        return datetime.utcnow() + timedelta(days=1)
    
    # 1. Try ISO parsing first
    try:
        return datetime.fromisoformat(date_str.replace('Z', '+00:00'))
    except:
        pass

    # 2. Handle 'Xth of every month' or 'Xth'
    # Pattern to match numbers like 14, 14th, 1st, etc.
    day_match = re.search(r'(\d+)(?:st|nd|rd|th)?', date_str.lower())
    if day_match:
        target_day = int(day_match.group(1))
        now = datetime.utcnow()
        
        # Try to fit target_day into current month
        try:
            # If target day has passed this month, move to next month
            if target_day <= now.day:
                # Move to first of next month
                if now.month == 12:
                    due = datetime(now.year + 1, 1, target_day)
                else:
                    due = datetime(now.year, now.month + 1, target_day)
            else:
                due = datetime(now.year, now.month, target_day)
            return due
        except ValueError:
            # Day out of range for month (e.g. 31st), default to last day of current/next month
            return now + timedelta(days=30)

    # 3. Last fallback: tomorrow
    return datetime.utcnow() + timedelta(days=1)

def handle_create_task(arguments: dict, db: Session):
    """Creates a new task or bill."""
    try:
        # Pre-process next_due if it's a string
        if "next_due" in arguments and isinstance(arguments["next_due"], str):
            arguments["next_due"] = parse_due_date(arguments["next_due"])
            
        task_in = TaskCreate(**arguments)
        res = create_task(item=task_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully created task: {arguments.get('title')}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error creating task: {e}")
        return {"status": "error", "message": f"Validation Error: {str(e)}. Please provide a valid date format."}

def handle_update_task(arguments: dict, db: Session):
    """Updates an existing task or marks it as completed."""
    task_id = arguments.get("id")
    if not task_id:
        # Fuzzy match by title if ID is missing (common with LLM)
        title = arguments.get("title")
        t = db.query(ScheduledTask).filter(ScheduledTask.title.ilike(f"%{title}%")).first()
        if t:
            task_id = t.id
        else:
            return {"status": "error", "message": f"Task matching '{title}' not found."}

    try:
        update_in = TaskUpdate(**arguments)
        res = update_task(id=task_id, task_update=update_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully updated task: {task_id}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error updating task: {e}")
        return {"status": "error", "message": str(e)}

def handle_delete_task(arguments: dict, db: Session):
    """Removes a task/bill."""
    task_id = arguments.get("id")
    if not task_id:
        title = arguments.get("title")
        t = db.query(ScheduledTask).filter(ScheduledTask.title.ilike(f"%{title}%")).first()
        if t:
            task_id = t.id

    if not task_id:
        return {"status": "error", "message": "Task ID or matching title required for deletion."}

    try:
        res = delete_task(id=task_id, db=db)
        return {
            "status": "success",
            "message": f"Successfully deleted task: {task_id}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error deleting task: {e}")
        return {"status": "error", "message": str(e)}