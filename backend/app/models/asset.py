from sqlalchemy import Column, Integer, String, Float, DateTime, Enum, ForeignKey
from sqlalchemy.sql import func
import enum
from app.database import Base

class AssetType(str, enum.Enum):
    CASH = "CASH"
    STOCK = "STOCK"
    CRYPTO = "CRYPTO"
    REAL_ESTATE = "REAL_ESTATE"
    OTHER = "OTHER"

class Asset(Base):
    __tablename__ = "assets"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    ticker = Column(String, nullable=True) # Optional, mainly for stocks
    type = Column(Enum(AssetType), default=AssetType.OTHER)
    holdings = Column(Float, default=0.0) # Quantity of asset (e.g. shares, coins)
    price_per_unit = Column(Float, default=0.0) # Used for static assets (like cash=1.0)
    user_id = Column(Integer, ForeignKey("users.id"))
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())
