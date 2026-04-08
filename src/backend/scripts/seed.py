from sqlalchemy.orm import Session
from datetime import datetime, timedelta
import pytz
from app.database import engine, Base, SessionLocal
from app.models.user import User
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.transaction import Transaction, TradeType
import dateutil.parser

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

    # Prevent re-seeding if the user already has established ledger items
    existing_items = db.query(LedgerItem).filter(LedgerItem.user_id == dummy_user.id).first()
    if existing_items:
        print("Database already seeded with ledger items. Skipping seed.")
        db.close()
        return

    now = datetime.now(pytz.utc)

    # 2. Add some items using the new Ledger system with varied purchase dates
    items = [
        LedgerItem(
            name="Emergency Fund", 
            category=LedgerItemType.CASH_SAVINGS, 
            value=25000.0, 
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "CASH_SAVINGS", "institution": "High Yield Bank", "apy": 4.5},
            created_at=now - timedelta(days=365 * 6) # 6 years ago
        ),
        LedgerItem(
            name="Apple Stock", 
            category=LedgerItemType.EQUITY, 
            value=50.0 * 175.0, # holdings * price_per_unit
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "AAPL", "holdings": 50.0, "purchase_price": 175.0, "date_purchased": (now - timedelta(days=365 * 3)).date().isoformat()},
            created_at=now - timedelta(days=365 * 3) # 3 years ago
        ),
        LedgerItem(
            name="Primary Residence", 
            category=LedgerItemType.REAL_ESTATE, 
            value=450000.0, 
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "REAL_ESTATE", "address": "123 Main St"},
            created_at=now - timedelta(days=365 * 2) # 2 years ago
        ),
        LedgerItem(
            name="Mortgage", 
            category=LedgerItemType.MORTGAGE, 
            value=350000.0, 
            is_liability=1, 
            user_id=dummy_user.id,
            attributes={
                "type": "MORTGAGE", 
                "interest_rate": 3.5, 
                "original_loan_amount": 400000.0,
                "monthly_payment": 1800.0
            },
            created_at=now - timedelta(days=365 * 2) # 2 years ago
        ),
        LedgerItem(
            name="Car Loan",
            category=LedgerItemType.AUTO_LOAN,
            value=15000.0,
            is_liability=1,
            user_id=dummy_user.id,
            attributes={
                "type": "AUTO_LOAN",
                "interest_rate": 4.25,
                "original_loan_amount": 25000.0,
                "monthly_payment": 450.0
            },
            created_at=now - timedelta(days=365) # 1 year ago
        ),
        LedgerItem(
            name="Vanguard S&P 500", 
            category=LedgerItemType.EQUITY, 
            value=120.0 * 400.0,
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "VOO", "holdings": 120.0, "purchase_price": 400.0, "date_purchased": (now - timedelta(days=120)).date().isoformat()},
            created_at=now - timedelta(days=120) # 4 months ago
        ),
        LedgerItem(
            name="Tesla Inc.",
            category=LedgerItemType.EQUITY,
            value=30.0 * 220.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "TSLA", "holdings": 30.0, "purchase_price": 220.0, "date_purchased": (now - timedelta(days=365)).date().isoformat()},
            created_at=now - timedelta(days=365)
        ),
        LedgerItem(
            name="Microsoft Corp.",
            category=LedgerItemType.EQUITY,
            value=25.0 * 310.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "MSFT", "holdings": 25.0, "purchase_price": 310.0, "date_purchased": (now - timedelta(days=540)).date().isoformat()},
            created_at=now - timedelta(days=540)
        ),
        LedgerItem(
            name="Amazon.com Inc.",
            category=LedgerItemType.EQUITY,
            value=15.0 * 140.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "AMZN", "holdings": 15.0, "purchase_price": 140.0, "date_purchased": (now - timedelta(days=200)).date().isoformat()},
            created_at=now - timedelta(days=200)
        ),
        LedgerItem(
            name="NVIDIA Corp.",
            category=LedgerItemType.EQUITY,
            value=40.0 * 450.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "NVDA", "holdings": 40.0, "purchase_price": 450.0, "date_purchased": (now - timedelta(days=300)).date().isoformat()},
            created_at=now - timedelta(days=300)
        ),
        LedgerItem(
            name="Alphabet Inc.",
            category=LedgerItemType.EQUITY,
            value=20.0 * 135.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "GOOGL", "holdings": 20.0, "purchase_price": 135.0, "date_purchased": (now - timedelta(days=450)).date().isoformat()},
            created_at=now - timedelta(days=450)
        ),
        LedgerItem(
            name="Meta Platforms Inc.",
            category=LedgerItemType.EQUITY,
            value=18.0 * 320.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "META", "holdings": 18.0, "purchase_price": 320.0, "date_purchased": (now - timedelta(days=180)).date().isoformat()},
            created_at=now - timedelta(days=180)
        ),
        LedgerItem(
            name="JPMorgan Chase & Co.",
            category=LedgerItemType.EQUITY,
            value=35.0 * 175.0,
            is_liability=0,
            user_id=dummy_user.id,
            attributes={"type": "EQUITY", "ticker": "JPM", "holdings": 35.0, "purchase_price": 175.0, "date_purchased": (now - timedelta(days=600)).date().isoformat()},
            created_at=now - timedelta(days=600)
        ),
        LedgerItem(
            name="Credit Card Debt", 
            category=LedgerItemType.CREDIT_CARD, 
            value=2500.0,
            is_liability=1, 
            user_id=dummy_user.id,
            attributes={
                "type": "CREDIT_CARD", 
                "interest_rate_apr": 19.9,
                "monthly_payment": 250.0
            },
            created_at=now - timedelta(days=14) # 2 weeks ago
        ),
        LedgerItem(
            name="Bitcoin", 
            category=LedgerItemType.CRYPTO, 
            value=0.5 * 65000.0,
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "CRYPTO", "ticker": "BTC", "holdings": 0.5, "purchase_price": 60000.0, "date_purchased": (now - timedelta(days=365 * 2)).date().isoformat()},
            created_at=now - timedelta(days=365 * 2) 
        ),
        LedgerItem(
            name="Ethereum", 
            category=LedgerItemType.CRYPTO, 
            value=4.0 * 3500.0,
            is_liability=0, 
            user_id=dummy_user.id,
            attributes={"type": "CRYPTO", "ticker": "ETH", "holdings": 4.0, "purchase_price": 1200.0, "date_purchased": (now - timedelta(days=365)).date().isoformat()},
            created_at=now - timedelta(days=365) 
        ),
    ]

    for item in items:
        existing = db.query(LedgerItem).filter(LedgerItem.name == item.name).first()
        if not existing:
            db.add(item)
            db.flush() # Get the ID
            
            # Create the genesis transaction to match the architecture
            tx_date = item.created_at
            trade_type = TradeType.DEPOSIT
            shares = item.value
            price = 1.0
            
            attrs = item.attributes or {}
            
            if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO):
                trade_type = TradeType.BUY
                shares = attrs.get("holdings", 1.0)
                price = attrs.get("purchase_price", item.value / max(shares, 1))
                if "date_purchased" in attrs:
                    try:
                        tx_date = dateutil.parser.isoparse(attrs["date_purchased"])
                    except:
                        pass
            
            # For liabilities, we also use DEPOSIT to represent the initial balance inflow
            # The architecture handles is_liability logic in aggregation.
            
            initial_tx = Transaction(
                ledger_item_id=item.id,
                trade_type=trade_type,
                shares=shares,
                price=price,
                date=tx_date
            )
            db.add(initial_tx)
            
    db.commit()
    db.close()
    print("Database seeded successfully with dummy ledger items.")

if __name__ == "__main__":
    seed_db()
