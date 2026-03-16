from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.main import app
from app.database import Base, get_db

# Use a separate SQLite database for testing
SQLALCHEMY_DATABASE_URL = "sqlite:///./test.db"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL, connect_args={"check_same_thread": False}
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Import models so Base detects all tables before creation
from app.models.user import User
from app.models.ledger import LedgerItem

Base.metadata.create_all(bind=engine)

def override_get_db():
    try:
        db = TestingSessionLocal()
        yield db
    finally:
        db.close()

app.dependency_overrides[get_db] = override_get_db

client = TestClient(app)

def test_create_standard_asset():
    response = client.post(
        "/api/ledger/",
        json={
            "name": "Chase Checking",
            "value": 5000.0,
            "is_liability": False,
            "attributes": {
                "type": "CASH_CHECKING",
                "institution": "Chase Bank",
                "apy": 0.01
            }
        }
    )
    assert response.status_code == 201
    data = response.json()
    assert data["name"] == "Chase Checking"
    assert data["is_liability"] is False
    assert data["attributes"]["institution"] == "Chase Bank"

def test_create_liability_mortgage():
    response = client.post(
        "/api/ledger/",
        json={
            "name": "Primary Home Mortgage",
            "value": 350000.0,
            "is_liability": True,
            "attributes": {
                "type": "MORTGAGE",
                "interest_rate": 0.05,
                "original_loan_amount": 400000.0,
                "escrow_amount": 500.0
            }
        }
    )
    assert response.status_code == 201
    data = response.json()
    assert data["is_liability"] is True
    assert data["attributes"]["interest_rate"] == 0.05

def test_create_custom_item():
    response = client.post(
        "/api/ledger/",
        json={
            "name": "Vintage Watch Collection",
            "value": 15000.0,
            "is_liability": False,
            "attributes": {
                "type": "CUSTOM_ASSET",
                "metadata": {
                    "brand": "Rolex",
                    "year": 1985,
                    "condition": "Mint"
                }
            }
        }
    )
    assert response.status_code == 201
    data = response.json()
    assert data["category"] == "CUSTOM_ASSET"
    assert data["attributes"]["metadata"]["brand"] == "Rolex"

def test_llm_context_endpoint():
    response = client.get("/api/ledger/llm-context")
    assert response.status_code == 200
    data = response.json()
    assert "statement_date" in data
    assert "financial_summary" in data
    assert "assets" in data
    assert "liabilities" in data
    
    # Check if the created items are present
    assert len(data["assets"]) >= 2 # Checking + Watch
    assert len(data["liabilities"]) >= 1 # Mortgage
