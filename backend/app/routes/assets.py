from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import List
from ..database import get_db
from ..models.asset import Asset
from ..schemas.asset import AssetCreate, AssetResponse, AssetUpdate

router = APIRouter()

# Note: In a real app with auth, we'd get user_id from token.
# For this single-user local version, we'll hardcode user_id=1 for now.
CURRENT_USER_ID = 1

@router.get("/", response_model=List[AssetResponse])
def read_assets(db: Session = Depends(get_db)):
    assets = db.query(Asset).filter(Asset.user_id == CURRENT_USER_ID).all()
    return assets

@router.post("/", response_model=AssetResponse)
def create_asset(asset: AssetCreate, db: Session = Depends(get_db)):
    db_asset = Asset(**asset.model_dump(), user_id=CURRENT_USER_ID)
    db.add(db_asset)
    db.commit()
    db.refresh(db_asset)
    return db_asset

@router.put("/{asset_id}", response_model=AssetResponse)
def update_asset(asset_id: int, asset_update: AssetUpdate, db: Session = Depends(get_db)):
    db_asset = db.query(Asset).filter(Asset.id == asset_id, Asset.user_id == CURRENT_USER_ID).first()
    if not db_asset:
        raise HTTPException(status_code=404, detail="Asset not found")
        
    update_data = asset_update.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_asset, key, value)
        
    db.commit()
    db.refresh(db_asset)
    return db_asset

@router.delete("/{asset_id}")
def delete_asset(asset_id: int, db: Session = Depends(get_db)):
    db_asset = db.query(Asset).filter(Asset.id == asset_id, Asset.user_id == CURRENT_USER_ID).first()
    if not db_asset:
        raise HTTPException(status_code=404, detail="Asset not found")
        
    db.delete(db_asset)
    db.commit()
    return {"ok": True}
