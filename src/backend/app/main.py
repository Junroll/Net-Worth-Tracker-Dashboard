from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import engine, Base
from .services.migrations import migrate_transactions
from .services.card_statements import migrate_cards
from .services.change_tracking import install_change_tracking
from .models.user import User
from .models.ledger import LedgerItem
from .models.market import migrate_prices
from .models.equity import EquityHistory
from .models.crypto import CryptoHistory
from .models.goal import Goal
from .models.account import Account
from .models.transaction import Transaction
from .models.alert import Alert
from .models.scheduled_task import ScheduledTask
from .models.setting import UserSettings
from contextlib import asynccontextmanager
from apscheduler.schedulers.background import BackgroundScheduler
from .services.market_data import run_startup_gap_fill, run_heartbeat
from .services.crypto_data import run_crypto_startup_gap_fill, run_crypto_heartbeat
import threading


def run_all_startup_gap_fills():
    run_startup_gap_fill()
    run_crypto_startup_gap_fill()

def run_all_heartbeats():
    run_heartbeat()
    run_crypto_heartbeat()
    
    from .database import SessionLocal
    from .services.alert_engine import evaluate_alerts
    from .services.task_scheduler import advance_completed_tasks
    db = SessionLocal()
    try:
        evaluate_alerts(db)
        advance_completed_tasks(db)
    finally:
        db.close()

@asynccontextmanager
async def lifespan(app: FastAPI):
    migrate_transactions(engine.url.database)
    Base.metadata.create_all(bind=engine)
    migrate_prices(engine)
    migrate_cards(engine.url.database)
    install_change_tracking(engine)
    
    # Run gap fill in background thread so it doesn't block startup
    threading.Thread(target=run_all_startup_gap_fills, daemon=True).start()
    
    # Start scheduler
    scheduler = BackgroundScheduler()
    scheduler.add_job(run_all_heartbeats, 'cron', minute='*/5')
    scheduler.start()
    
    yield
    
    scheduler.shutdown()

app = FastAPI(title="Lumen API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"], # React Vite default
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from .routes import dashboard
app.include_router(dashboard.router, prefix="/api/dashboard", tags=["dashboard"])
from .routes import market, ledger, crypto, goals, account, transactions, alerts, tasks, settings

app.include_router(market.router, prefix="/api/market", tags=["market"])
app.include_router(crypto.router, prefix="/api/market/crypto", tags=["crypto"])
app.include_router(ledger.router, prefix="/api/ledger", tags=["ledger"])
app.include_router(goals.router, prefix="/api/goals", tags=["goals"])
app.include_router(account.router, prefix="/api/accounts", tags=["accounts"])
app.include_router(transactions.router, prefix="/api/transactions", tags=["transactions"])
app.include_router(alerts.router, prefix="/api/alerts", tags=["alerts"])
app.include_router(tasks.router, prefix="/api/tasks", tags=["tasks"])
app.include_router(settings.router, prefix="/api/settings", tags=["settings"])

@app.get("/api/health")
def health_check():
    return {"status": "ok"}
