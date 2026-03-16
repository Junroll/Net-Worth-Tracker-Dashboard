from sqlalchemy.orm import Session
from .database import engine, Base, SessionLocal
from .models.user import User
from .models.ledger import LedgerItem, LedgerItemType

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

    # 2. Add some assets using the new Ledger system
    assets = [
        LedgerItem(
            name="Emergency Fund", 
            category=LedgerItemType.CASH_SAVINGS, 
            value=25000.0, 
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "CASH_SAVINGS", "institution": "Bank", "apy": 0.045}
        ),
        LedgerItem(
            name="Apple Stock", 
            category=LedgerItemType.INVESTMENT, 
            value=50.0 * 175.0, # holdings * price_per_unit
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "INVESTMENT", "ticker": "AAPL", "holdings": 50.0}
        ),
        LedgerItem(
            name="Primary Residence", 
            category=LedgerItemType.REAL_ESTATE, 
            value=450000.0, 
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "REAL_ESTATE", "address": "123 Main St"}
        ),
        LedgerItem(
            name="Vanguard S&P 500", 
            category=LedgerItemType.INVESTMENT, 
            value=120.0 * 400.0,
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "INVESTMENT", "ticker": "VOO", "holdings": 120.0}
        ),
    ]

    for asset in assets:
        existing = db.query(LedgerItem).filter(LedgerItem.name == asset.name).first()
        if not existing:
            db.add(asset)
            
    db.commit()
    db.close()
    print("Database seeded successfully with dummy ledger items.")

if __name__ == "__main__":
    seed_db()
