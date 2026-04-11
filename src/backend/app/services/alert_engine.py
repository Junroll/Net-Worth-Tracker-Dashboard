from sqlalchemy.orm import Session
from app.models.alert import Alert, AlertType, AlertSeverity
from app.routes.goals import get_goals

def evaluate_alerts(db: Session):
    user_id = 1
    
    # 1. Goal Milestones
    goals_data = get_goals(db=db)
    
    for goal_info in goals_data:
        percent = goal_info.get("progress_percentage", 0)
        title_str = goal_info.get("title", "Goal")
        
        milestones = [25.0, 50.0, 75.0, 100.0]
        
        achieved = None
        for m in milestones:
            if percent >= m:
                achieved = m
                
        if achieved:
            title = f"Goal Milestone: {int(achieved)}%"
            # Check if this alert already exists
            existing = db.query(Alert).filter(
                Alert.user_id == user_id, 
                Alert.type == AlertType.GOAL_MILESTONE,
                Alert.title == title,
                Alert.message.like(f"%{title_str}%")
            ).first()
            if not existing:
                alert = Alert(
                    user_id=user_id,
                    type=AlertType.GOAL_MILESTONE,
                    severity=AlertSeverity.info,
                    title=title,
                    message=f"You've reached {int(achieved)}% of your goal: {title_str}!"
                )
                db.add(alert)
                
    db.commit()
