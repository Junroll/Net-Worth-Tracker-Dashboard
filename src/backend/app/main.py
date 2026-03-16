from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import engine, Base
from .routes import market, ledger
from .models.user import User
from .models.ledger import LedgerItem
from .seed import seed_db
from contextlib import asynccontextmanager

# Initialize DB Tables
Base.metadata.create_all(bind=engine)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Auto-seed dummy data into database on application startup
    seed_db()
    yield

app = FastAPI(title="Net Worth Tracker API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"], # React Vite default
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(market.router, prefix="/api/market", tags=["market"])
app.include_router(ledger.router, prefix="/api/ledger", tags=["ledger"])

@app.get("/api/health")
def health_check():
    return {"status": "ok"}
