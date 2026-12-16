"""HTTP regression tests with an isolated in-memory database and no lifespan jobs."""

from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models.setting import UserSettings
from app.models.user import User
from app.services.task_scheduler import advance_completed_tasks


@pytest.fixture
def api():
    engine = create_engine(
        "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(User(id=1, email="test@example.invalid"))
        session.commit()
        app.dependency_overrides[get_db] = lambda: session
        client = TestClient(app)
        try:
            yield client, session
        finally:
            client.close()
            app.dependency_overrides.clear()
    engine.dispose()


def test_retained_routes(api):
    client, _ = api
    for path in (
        "health",
        "market/portfolio-value",
        "market/distribution",
        "ledger/",
        "accounts/",
        "goals/",
        "tasks/",
        "alerts/",
        "settings/",
        "market/equities/history",
        "market/crypto/history",
        "market/cash/total-history",
    ):
        assert client.get("/api/" + path).is_success, path


def test_alert_settings_preserve_scheduler_state(api):
    client, db = api
    record = UserSettings(
        user_id=1, config={"obsolete": True, "last_market_eval_date": "2026-01-02"}
    )
    db.add(record)
    db.commit()
    assert client.get("/api/settings/").json() == {}
    prefs = {"alert_balance_threshold": 10, "allowDuplicates": False}
    res = client.post("/api/settings/", json={"settings": {**prefs, "obsolete": True}})
    assert res.json() == prefs
    assert record.config == {**prefs, "last_market_eval_date": "2026-01-02"}


def test_cash_goal_and_alert(api):
    client, _ = api
    bank = client.post(
        "/api/ledger/",
        json={
            "name": "Test",
            "value": 100,
            "is_liability": False,
            "attributes": {"type": "CASH_SAVINGS", "date_purchased": "2025-01-01"},
        },
    ).json()
    tx = client.post(
        "/api/transactions/",
        json={
            "ledger_item_id": bank["id"],
            "trade_type": "DEPOSIT",
            "shares": 50,
            "price": 1,
            "date": "2025-02-01T12:00:00Z",
        },
    )
    assert tx.is_success
    goal = client.post(
        "/api/goals/",
        json={
            "title": "Save",
            "goal_type": "TARGET_BALANCE",
            "term_length": "SHORT_TERM",
            "target_amount": 200,
            "target_date": "2028-01-01",
            "linked_item_id": bank["id"],
        },
    ).json()
    assert goal["progress_percentage"] == 75
    for _ in range(2):
        assert client.post("/api/alerts/evaluate").is_success
    assert len(client.get("/api/alerts/").json()) == 1
    assert client.delete("/api/transactions/" + str(tx.json()["id"])).is_success
    assert client.get("/api/goals/").json()[0]["progress_percentage"] == 50


def test_completed_recurring_task_advances_once(api):
    client, db = api
    yesterday = datetime.now() - timedelta(days=1)
    task = {
        "title": "Review",
        "recurrence": "WEEKLY",
        "next_due": yesterday.isoformat(),
        "completed": True,
    }
    assert client.post("/api/tasks/", json=task).is_success
    advance_completed_tasks(db)
    advance_completed_tasks(db)
    [row] = client.get("/api/tasks/").json()
    assert datetime.fromisoformat(row["next_due"]) == yesterday + timedelta(days=7)
