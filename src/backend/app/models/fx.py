from sqlalchemy import Column, Date, Float, String

from app.database import Base


class Rate(Base):
    __tablename__ = "exchange_rate_history"
    currency = Column(String, primary_key=True)  # units per USD
    date = Column(Date, primary_key=True)
    rate = Column(Float, nullable=False)
