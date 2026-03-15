from pydantic import BaseModel, EmailStr
from typing import List
from .asset import AssetResponse

class UserBase(BaseModel):
    email: EmailStr

class UserCreate(UserBase):
    password: str

class UserResponse(UserBase):
    id: int
    assets: List[AssetResponse] = []

    class Config:
        from_attributes = True
