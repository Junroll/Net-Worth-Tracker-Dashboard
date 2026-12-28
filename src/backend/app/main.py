import threading
from contextlib import asynccontextmanager

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import engine
from .routes import (
    account,
    alerts,
    crypto,
    dashboard,
    goals,
    ledger,
    market,
    settings,
    storage,
    tasks,
    transactions,
)
from .services import snapshots
from .services.maintenance import coordinated
from .services.market_data import refresh_markets
from .storage import running


@coordinated
def run_all_heartbeats():
    try:
        refresh_markets(heartbeat=True)
    finally:
        snapshots.run()
    from .database import SessionLocal
    from .services.alert_engine import evaluate_alerts
    from .services.task_scheduler import advance_completed_tasks

    with SessionLocal() as db:
        evaluate_alerts(db)
        advance_completed_tasks(db)


@coordinated
def startup_refresh(currency="USD"):
    from .database import SessionLocal
    from .services.fx import refresh_fx

    with SessionLocal() as db:
        refresh_fx(db, currency)
    refresh_markets(heartbeat=False)
    from datetime import UTC, datetime

    from .services.intervals import prune

    with SessionLocal() as db:
        prune(db, datetime.now(UTC))
        from .models.snapshots import Maintenance
        from .services.books import today

        db.get(Maintenance, 1).last_cleanup_date = today()
        db.commit()
    snapshots.run()


@asynccontextmanager
async def lifespan(app: FastAPI):
    with running(engine, app):
        async with jobs(app):
            yield


@asynccontextmanager
async def jobs(app):
    snapshots.pending.enabled = True

    # The desktop transport starts maintenance after flushing its first snapshot.
    if not getattr(app.state, "desktop", False):
        threading.Thread(target=startup_refresh, daemon=True).start()

    # Start scheduler
    scheduler = BackgroundScheduler()
    scheduler.add_job(run_all_heartbeats, "cron", minute="*/5")
    scheduler.add_job(startup_refresh, "cron", hour=1, minute=5, timezone="America/New_York")
    scheduler.start()

    try:
        yield
    finally:
        snapshots.pending.enabled = False
        if snapshots.pending.timer:
            snapshots.pending.timer.cancel()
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
app.include_router(storage.router, prefix="/api/dashboard", tags=["storage"])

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
