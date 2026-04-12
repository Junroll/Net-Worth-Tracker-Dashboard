from sqlalchemy.orm import Session
from app.routes.goals import create_goal, update_goal, delete_goal
from app.schemas.goal import GoalCreate, GoalUpdate
from app.models.goal import Goal
import logging

logger = logging.getLogger(__name__)

def handle_create_goal(arguments: dict, db: Session):
    """Creates a new financial goal with semantic autolinking for metrics and assets."""
    title = arguments.get("title", "")
    linked_metric = arguments.get("linked_metric")
    linked_item_id = arguments.get("linked_item_id")
    
    # 1. Semantic Autolinking for Metrics
    if not linked_metric and not linked_item_id:
        title_lower = title.lower()
        if "net worth" in title_lower:
            arguments["linked_metric"] = "NET_WORTH"
        elif "asset" in title_lower:
            arguments["linked_metric"] = "TOTAL_ASSETS"
        elif "debt" in title_lower or "liabilit" in title_lower:
            arguments["linked_metric"] = "TOTAL_LIABILITIES"

    # 2. Semantic Autolinking for Specific Assets (Fuzzy Lookup)
    if not arguments.get("linked_metric") and not linked_item_id:
        from app.routes.ledger import get_ledger_items
        # Reuse existing service logic (which includes value recalculations/PnL)
        all_items = get_ledger_items(db=db)
        for item in all_items:
            if item.name.lower() in title.lower():
                arguments["linked_item_id"] = item.id
                break

    try:
        # Validate and prepare schema
        goal_in = GoalCreate(**arguments)
        
        # Reuse existing route logic (it handles user_id=1, initial_balance, and response enrichment)
        res = create_goal(goal_in=goal_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully created financial goal: {title}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error creating goal via LLM tools: {e}")
        return {"status": "error", "message": str(e)}

def handle_update_goal(arguments: dict, db: Session):
    """Updates an existing financial goal's parameters."""
    goal_title = arguments.get("title")
    
    # Simple user_id filter (consistent with our dev hardcode)
    goal = db.query(Goal).filter(Goal.user_id == 1, Goal.title.ilike(f"%{goal_title}%")).first()
    
    if not goal:
        return {"status": "error", "message": f"Goal '{goal_title}' not found."}

    try:
        # Create update schema (handles partial updates automatically)
        goal_update = GoalUpdate(**arguments)
        res = update_goal(goal_id=goal.id, goal_in=goal_update, db=db)
        return {
            "status": "success",
            "message": f"Successfully updated financial goal: {goal_title}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error updating goal: {e}")
        return {"status": "error", "message": str(e)}

def handle_delete_goal(arguments: dict, db: Session):
    """Removes a financial goal."""
    goal_title = arguments.get("title")
    goal = db.query(Goal).filter(Goal.user_id == 1, Goal.title.ilike(f"%{goal_title}%")).first()
    
    if not goal:
        return {"status": "error", "message": f"Goal '{goal_title}' not found."}

    try:
        res = delete_goal(goal_id=goal.id, db=db)
        return {
            "status": "success",
            "message": f"Successfully deleted financial goal: {goal_title}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error deleting goal: {e}")
        return {"status": "error", "message": str(e)}