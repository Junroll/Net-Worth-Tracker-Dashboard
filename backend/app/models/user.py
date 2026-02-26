from sqlalchemy import Column, Integer, String
from sqlalchemy.orm import relationship
from app.database import Base
from .asset import Asset

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True)
    hashed_password = Column(String)

    # Note: Setting this up for future multi-user support
    assets = relationship("Asset", back_populates="user")

# Need to update Asset model for bi-directional relationship
Asset.user = relationship("User", back_populates="assets")
