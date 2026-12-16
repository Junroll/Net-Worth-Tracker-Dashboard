import pytz
from sqlalchemy.orm import Session
from sqlalchemy import func, and_
from app.models.alert import Alert, AlertType, AlertSeverity
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.transaction import Transaction, TradeType
from app.models.setting import UserSettings
from app.models.equity import EquityHistory
from app.models.crypto import CryptoHistory
from app.routes.goals import get_goals
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm.attributes import flag_modified

eastern = pytz.timezone('US/Eastern')

def evaluate_alerts(db: Session):
    user_id = 1
    
    # 0. Fetch Settings from single JSON record
    settings_record = db.query(UserSettings).filter(UserSettings.user_id == user_id).first()
    config = settings_record.config if settings_record else {}
    
    threshold_pct = float(config.get("alert_balance_threshold", 5.0))
    cooldown_hours = int(config.get("alert_cooldown_hours", 24))
    eval_mode = config.get("alert_evaluation_mode", "live")
    
    now_utc = datetime.now(timezone.utc)
    now_est = now_utc.astimezone(eastern)
    cooldown_time = now_utc - timedelta(hours=cooldown_hours)

    def should_suppress(type: AlertType, title: str, asset_id: int = None):
        query = db.query(Alert).filter(
            Alert.user_id == user_id,
            Alert.type == type,
            Alert.title == title,
            Alert.asset_id == asset_id
        )
        
        if type == AlertType.GOAL_MILESTONE:
            # For milestones, suppress if ANY alert for this level exists (no time limit)
            # This prevents daily duplicates once a milestone is achieved
            existing = query.first()
        else:
            # For other alerts (like balance changes), suppress if unread OR within cooldown
            existing = query.filter(
                (Alert.read.is_(False)) | (Alert.created_at >= cooldown_time)
            ).first()
        
        return existing is not None

    # Determine if we should evaluate market items (Equity/Crypto)
    should_evaluate_market = True
    if eval_mode == "close":
        # Check if it's after 4 PM EST and we haven't run today
        target_hour = 16
        last_eval_date = config.get("last_market_eval_date")
        today_str = now_est.date().isoformat()
        
        # Only run if it's after 4 PM and we haven't already marked today as done
        is_after_close = now_est.hour >= target_hour
        
        if is_after_close and last_eval_date != today_str:
            should_evaluate_market = True
            # Update last run date in config
            config["last_market_eval_date"] = today_str
            if settings_record:
                settings_record.config = config
                flag_modified(settings_record, "config")
                db.add(settings_record)
        else:
            should_evaluate_market = False

    # 1. Goal Milestones (Always Checked)
    goals_data = get_goals(db=db)
    for goal_info in goals_data:
        percent = goal_info.get("progress_percentage", 0)
        title_str = goal_info.get("title", "Goal")
        milestones = [25.0, 50.0, 75.0, 100.0]
        achieved = next((m for m in reversed(milestones) if percent >= m), None)
        
        if achieved:
            title = f"Goal Milestone: {int(achieved)}%"
            if not should_suppress(AlertType.GOAL_MILESTONE, title, goal_info.get("id")):
                db.add(Alert(
                    user_id=user_id, type=AlertType.GOAL_MILESTONE, severity=AlertSeverity.info,
                    title=title, asset_id=goal_info.get("id"),
                    message=f"You've reached {int(achieved)}% of your goal: {title_str}!"
                ))

    # 2. Balance Changes
    cutoff_date = now_utc - timedelta(days=1)
    all_items = db.query(LedgerItem).filter(LedgerItem.user_id == user_id).all()
    
    # Pre-fetch Batch Data
    cash_item_ids = [item.id for item in all_items if item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS)]
    
    # 2a. Batch Cash Transactions (Fix N+1)
    cash_txs_map = {}
    if cash_item_ids:
        txs = db.query(Transaction).filter(
            Transaction.ledger_item_id.in_(cash_item_ids),
            Transaction.date == now_est.date()
        ).all()
        for tx in txs:
            cash_txs_map.setdefault(tx.ledger_item_id, []).append(tx)

    # 2b. Batch history for Equities and Crypto
    historical_equities = {}
    historical_cryptos = {}
    
    if should_evaluate_market:
        equity_tickers = {item.attributes.get("ticker") for item in all_items if item.category == LedgerItemType.EQUITY and item.attributes.get("ticker")}
        crypto_tickers = {item.attributes.get("ticker") for item in all_items if item.category == LedgerItemType.CRYPTO and item.attributes.get("ticker")}
        
        def get_batch_history(model, tickers, cutoff):
            if not tickers: return {}
            subq = db.query(model.ticker, func.max(model.date).label("max_date"))\
                     .filter(model.ticker.in_(tickers), model.date <= cutoff)\
                     .group_by(model.ticker).subquery()
            records = db.query(model.ticker, model.close_price)\
                        .join(subq, and_(model.ticker == subq.c.ticker, model.date == subq.c.max_date)).all()
            return {r.ticker: r.close_price for r in records}

        historical_equities = get_batch_history(EquityHistory, equity_tickers, cutoff_date)
        historical_cryptos = get_batch_history(CryptoHistory, crypto_tickers, cutoff_date)

    # 3. Process Individual Items
    for item in all_items:
        change_amount = 0
        delta_pct = 0
        direction = ""

        if item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS):
            # Cash logic: uses pre-fetched batches
            recent_txs = cash_txs_map.get(item.id, [])
            change_amount = float(sum(tx.shares if tx.trade_type == TradeType.DEPOSIT else -tx.shares for tx in recent_txs))
            previous_balance = item.value - change_amount
            if previous_balance > 0:
                delta_pct = (abs(change_amount) / previous_balance) * 100
                direction = "increased" if change_amount > 0 else "decreased"

        elif should_evaluate_market and item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO):
            # Equity/Crypto logic: price based
            ticker = item.attributes.get("ticker")
            history = historical_equities if item.category == LedgerItemType.EQUITY else historical_cryptos
            hist_price = history.get(ticker)
            
            if hist_price and item.current_price:
                diff = item.current_price - hist_price
                delta_pct = (diff / hist_price) * 100
                direction = "increased" if delta_pct > 0 else "decreased"
                delta_pct = abs(delta_pct)
                change_amount = diff * item.attributes.get("holdings", 0)

        # Trigger Alert
        if delta_pct >= threshold_pct:
            title = f"Large Balance Change: {item.name}"
            if not should_suppress(AlertType.BALANCE_CHANGE, title, item.id):
                severity = AlertSeverity.warning if delta_pct >= threshold_pct * 2 else AlertSeverity.info
                db.add(Alert(
                    user_id=user_id, type=AlertType.BALANCE_CHANGE, severity=severity,
                    title=title, asset_id=item.id,
                    message=f"Balance for {item.name} has {direction} by {delta_pct:.1f}% (${abs(change_amount):,.2f}) {'today' if item.id in cash_item_ids else 'in the last 24h'}."
                ))

    db.commit()
