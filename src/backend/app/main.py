from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import engine, Base
from .routes import assets, market

# Initialize DB Tables
Base.metadata.create_all(bind=engine)

app = FastAPI(title="Net Worth Tracker API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"], # React Vite default
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(assets.router, prefix="/api/assets", tags=["assets"])
app.include_router(market.router, prefix="/api/market", tags=["market"])

@app.get("/api/health")
def health_check():
    return {"status": "ok"}
