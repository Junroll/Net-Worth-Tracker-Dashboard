from sqlalchemy import JSON, Column, ForeignKey, Integer

from app.database import Base


class MapRecord(Base):
    __tablename__ = "constellation_maps"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    revision = Column(Integer, nullable=False)
    data = Column(JSON, nullable=False)
    __mapper_args__ = {"version_id_col": revision}
