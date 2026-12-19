import threading
from contextlib import asynccontextmanager

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import Base, engine

# Register every mapped table before create_all, including tables used only by jobs.
from .models import (  # noqa: F401
    account,
    alert,
    constellation,
    crypto,
    equity,
    goal,
    ledger,
    scheduled_task,
    setting,
    transaction,
    user,
)
from .models.market import migrate_prices
from .routes import (
    account as account_routes,
)
from .routes import (
    alerts,
    dashboard,
    goals,
    market,
    settings,
    tasks,
    transactions,
)
from .routes import (
    crypto as crypto_routes,
)
from .routes import (
    ledger as ledger_routes,
)
from .services.card_statements import migrate_cards
from .services.change_tracking import install_change_tracking
from .services.market_data import refresh_markets
from .services.migrations import migrate_transactions


def run_all_heartbeats():
    refresh_markets(heartbeat=True)
    from .database import SessionLocal
    from .services.alert_engine import evaluate_alerts
    from .services.task_scheduler import advance_completed_tasks

    with SessionLocal() as db:
        evaluate_alerts(db)
        advance_completed_tasks(db)


@asynccontextmanager
async def lifespan(app: FastAPI):
    migrate_transactions(engine.url.database)
    Base.metadata.create_all(bind=engine)
    migrate_prices(engine)
    migrate_cards(engine.url.database)
    install_change_tracking(engine)

    # Run gap fill in background thread so it doesn't block startup
    threading.Thread(target=refresh_markets, kwargs={"heartbeat": False}, daemon=True).start()

    # Start scheduler
    scheduler = BackgroundScheduler()
    scheduler.add_job(run_all_heartbeats, "cron", minute="*/5")
    scheduler.start()

    try:
        yield
    finally:
        scheduler.shutdown()


app = FastAPI(title="Lumen API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],  # React Vite default
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(dashboard.router, prefix="/api/dashboard", tags=["dashboard"])

app.include_router(market.router, prefix="/api/market", tags=["market"])
app.include_router(crypto_routes.router, prefix="/api/market/crypto", tags=["crypto"])
app.include_router(ledger_routes.router, prefix="/api/ledger", tags=["ledger"])
app.include_router(goals.router, prefix="/api/goals", tags=["goals"])
app.include_router(account_routes.router, prefix="/api/accounts", tags=["accounts"])
app.include_router(transactions.router, prefix="/api/transactions", tags=["transactions"])
app.include_router(alerts.router, prefix="/api/alerts", tags=["alerts"])
app.include_router(tasks.router, prefix="/api/tasks", tags=["tasks"])
app.include_router(settings.router, prefix="/api/settings", tags=["settings"])


@app.get("/api/health")
def health_check():
    return {"status": "ok"}
