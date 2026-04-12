from sqlalchemy.orm import Session
from app.models.ledger import LedgerItem
from app.routes.ledger import get_ledger_context_for_llm
from app.services.calc import calculate_debt_paydown
import logging

logger = logging.getLogger(__name__)
CURRENT_USER_ID = 1

def handle_get_net_worth(db: Session):
    """Retrieves high-fidelity financial context including assets, liabilities, and goals."""
    return get_ledger_context_for_llm(db)

def handle_debt_payoff(arguments: dict, db: Session):
    """Simulates payoff timelines using SNOWBALL or AVALANCHE strategies."""
    strategy = arguments.get("strategy", "SNOWBALL").upper()
    extra_payment = float(arguments.get("extra_monthly_payment", 0))
    
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID, 
        LedgerItem.is_liability == 1
    ).all()
    
    liabilities = []
    for i in items:
        liabilities.append({
            "id": i.id,
            "name": i.name,
            "value": i.value,
            "attributes": i.attributes or {}
        })
    
    try:
        calc_result = calculate_debt_paydown(liabilities, strategy, extra_payment)
        return calc_result.get("summary", {})
    except Exception as e:
        logger.error(f"Error in LLM debt payoff calc: {e}")
        return {"status": "error", "message": str(e)}