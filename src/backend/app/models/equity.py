from sqlalchemy import Column, Integer, String, Float, DateTime
from app.database import Base

class EquityHistory(Base):
    __tablename__ = "equity_history"

    id = Column(Integer, primary_key=True, index=True)
    ticker = Column(String, index=True, nullable=False)
    date = Column(DateTime, index=True, nullable=False)
    close_price = Column(Float, nullable=False)
