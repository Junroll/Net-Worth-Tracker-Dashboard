from sqlalchemy import Column, DateTime, Float, Integer, String

from app.database import Base
from app.models.market import PriceMetadata


class EquityHistory(PriceMetadata, Base):
    __tablename__ = "equity_history"

    id = Column(Integer, primary_key=True)
    ticker = Column(String, nullable=False)
    date = Column(DateTime, index=True, nullable=False)
    open_price = Column(Float, nullable=True)
    close_price = Column(Float, nullable=False)
