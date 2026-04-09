from sqlalchemy import Column, Integer, String
from sqlalchemy.orm import relationship
from app.database import Base
from .ledger import LedgerItem

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True)
    hashed_password = Column(String)

    # Note: Setting this up for future multi-user support
    ledger_items = relationship("LedgerItem", back_populates="user")
    chat_sessions = relationship("ChatSession", back_populates="user")

# Need to update model for bi-directional relationship
LedgerItem.user = relationship("User", back_populates="ledger_items")
