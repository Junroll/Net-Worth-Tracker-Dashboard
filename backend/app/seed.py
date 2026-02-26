from sqlalchemy.orm import Session
from .database import engine, Base, SessionLocal
from .models.user import User
from .models.asset import Asset, AssetType

Base.metadata.create_all(bind=engine)

def seed_db():
    db = SessionLocal()
    
    # 1. Create a dummy user
    dummy_user = db.query(User).filter(User.email == "demo@example.com").first()
    if not dummy_user:
        dummy_user = User(email="demo@example.com", hashed_password="fake")
        db.add(dummy_user)
        db.commit()
        db.refresh(dummy_user)

    # 2. Add some assets
    assets = [
        Asset(name="Emergency Fund", type=AssetType.CASH, holdings=1.0, price_per_unit=25000.0, user_id=dummy_user.id),
        Asset(name="Apple Stock", ticker="AAPL", type=AssetType.STOCK, holdings=50.0, price_per_unit=175.0, user_id=dummy_user.id),
        Asset(name="Primary Residence", type=AssetType.REAL_ESTATE, holdings=1.0, price_per_unit=450000.0, user_id=dummy_user.id),
        Asset(name="Vanguard S&P 500", ticker="VOO", type=AssetType.STOCK, holdings=120.0, price_per_unit=400.0, user_id=dummy_user.id),
    ]

    for asset in assets:
        existing = db.query(Asset).filter(Asset.name == asset.name).first()
        if not existing:
            db.add(asset)
            
    db.commit()
    db.close()
    print("Database seeded successfully with dummy assets.")

if __name__ == "__main__":
    seed_db()
