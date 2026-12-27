"""HTTP regression tests with an isolated in-memory database and no lifespan jobs."""

from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base, enforce_foreign_keys, get_db
from app.main import app
from app.models.setting import UserSettings
from app.models.user import User
from app.services.task_scheduler import advance_completed_tasks


@pytest.fixture
def api():
    engine = create_engine(
        "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    event.listen(engine, "connect", enforce_foreign_keys)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(User(id=1, email="test@example.invalid"))
        session.commit()
        # Match production isolation: a rejected write must not leak objects to the next request.
        def request_db():
            with Session(engine, autoflush=False) as request:
                yield request

        app.dependency_overrides[get_db] = request_db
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


def create_position(client, monkeypatch, kind="EQUITY", linked=True):
    monkeypatch.setattr("app.services.market_data.backfill_symbol", lambda kind, symbol: None)
    bank = client.post(
        "/api/ledger/",
        json={
            "name": "Cash",
            "value": 1000,
            "is_liability": False,
            "attributes": {"type": "CASH_CHECKING", "date_purchased": "2025-01-01"},
        },
    ).json()
    payload = {
        "name": "Example",
        "value": 200,
        "is_liability": False,
        "attributes": {
            "type": kind,
            "ticker": "TEST",
            "holdings": 2,
            "purchase_price": 100,
            "date_purchased": "2025-01-02",
        },
    }
    if linked:
        payload["funding_id"] = bank["id"]
    response = client.post("/api/ledger/", json=payload)
    assert response.status_code == 201, response.text
    return bank["id"], response.json()["id"]


def trade(client, key, kind, qty, price, day, bank=None):
    return client.post(
        "/api/transactions/",
        json={
            "trade_type": kind,
            "ledger_item_id": key,
            "shares": qty,
            "price": price,
            "date": day,
            "funding_id": bank,
        },
    )


@pytest.mark.parametrize("kind,route", [("EQUITY", "equities"), ("CRYPTO", "crypto")])
def test_average_cost_and_linked_history(api, monkeypatch, kind, route):
    from app.models.crypto import CryptoHistory
    from app.models.equity import EquityHistory

    client, db = api
    bank, key = create_position(client, monkeypatch, kind)
    model = EquityHistory if kind == "EQUITY" else CryptoHistory
    db.add(model(ticker="TEST", date=datetime(2025, 1, 3, 19), close_price=150))
    db.commit()
    buy = trade(client, key, "BUY", 2, 120, "2025-01-03T12:00:00Z", bank)
    assert buy.json()["date"] == "2025-01-03"
    sale = trade(client, key, "SELL", 1, 140, "2025-01-03", bank)
    assert sale.is_success
    result = client.get(f"/api/market/{route}/history").json()
    [position] = result["holdings"]
    assert position["purchase_price"] == 110
    assert position["cost_basis"] == 330
    assert position["realized_pnl"] == 30
    assert position["unrealized_pnl"] == 120
    assert position["net_invested"] == 300
    series = client.get("/api/market/portfolio-history?timeframe=15Y").json()["history"]
    assert [r["close"] for r in series if r["date"] == "2025-01-03"] == [1150]
    assert (
        series[-1]["close"] == client.get("/api/market/portfolio-value").json()["total_net_worth"]
    )
    assert client.delete(f"/api/ledger/{bank}").status_code == 409
    linked = client.get(f"/api/transactions/{bank}").json()[0]
    assert linked["link_id"] == sale.json()["link_id"]
    assert client.delete(f"/api/transactions/{linked['id']}").is_success
    assert len(client.get(f"/api/transactions/{key}").json()) == 2
    assert len(client.get(f"/api/transactions/{bank}").json()) == 3


def test_rejections_are_atomic(api, monkeypatch):
    client, db = api
    bank, key = create_position(client, monkeypatch)
    for op, qty, day in [
        ("SELL", 3, "2025-01-03"),
        ("SELL", 1, "2025-01-01"),
        ("BUY", 20, "2025-02-01"),
    ]:
        assert trade(client, key, op, qty, 100, day, bank).status_code == 409
        assert len(client.get(f"/api/transactions/{key}").json()) == 1
        assert len(client.get(f"/api/transactions/{bank}").json()) == 2


def test_untracked_fractional_sale(api, monkeypatch):
    client, _ = api
    bank, key = create_position(client, monkeypatch, linked=False)
    for amount in ["0.1", "0.2", "1.7"]:
        assert trade(client, key, "SELL", amount, 110, "2025-02-01").is_success
    [holding] = client.get("/api/market/equities/history").json()["holdings"]
    assert holding["quantity"] == holding["cost_basis"] == 0
    assert holding["realized_pnl"] == 20
    assert len(client.get(f"/api/transactions/{bank}").json()) == 1


def test_edit_and_delete_linked_opening(api, monkeypatch):
    client, _ = api
    bank, key = create_position(client, monkeypatch)
    attrs = {
        "type": "EQUITY",
        "ticker": "TEST",
        "holdings": 3,
        "purchase_price": 120,
        "date_purchased": "2025-01-05",
    }
    assert client.put(f"/api/ledger/{key}", json={"attributes": attrs}).is_success
    tx = client.get(f"/api/transactions/{bank}").json()[0]
    assert (tx["shares"], tx["date"]) == (360, "2025-01-05")
    assert client.delete(f"/api/transactions/{tx['id']}").is_success
    assert client.get("/api/market/portfolio-value").json()["total_net_worth"] == 1000


def test_intraday_uses_daily_position_and_carries_prior_quotes(api, monkeypatch):
    from app.models.equity import EquityHistory

    client, db = api
    _, key = create_position(client, monkeypatch, "EQUITY")
    assert trade(client, key, "BUY", 1, 110, "2025-01-03").is_success
    response = client.post(
        "/api/ledger/",
        json={
            "name": "Other",
            "value": 50,
            "is_liability": False,
            "attributes": {
                "type": "EQUITY",
                "ticker": "OTHER",
                "holdings": 1,
                "purchase_price": 50,
                "date_purchased": "2025-01-02",
            },
        },
    )
    assert response.is_success
    db.add_all(
        [
            EquityHistory(ticker="OTHER", date=datetime(2025, 1, 2, 18), close_price=60),
            EquityHistory(ticker="TEST", date=datetime(2025, 1, 3, 15), close_price=120),
            EquityHistory(ticker="TEST", date=datetime(2025, 1, 3, 20), close_price=130),
        ]
    )
    db.commit()
    series = client.get("/api/market/equities/total-history?timeframe=1D").json()["history"]
    assert [point["close"] for point in series] == [420, 450]


def test_dashboard_no_seed_and_retired_view_preferences(api):
    client, db = api
    assert client.get('/api/dashboard').json()['accounts'] == []
    assert client.post('/api/ledger/reset').status_code in (404,405)
    previous = {"bubbles": True, "pinned": True, "unrelated": "keep"}
    row = UserSettings(user_id=1, config={"dashboard": {"preferences": previous}})
    db.add(row)
    db.commit()
    assert client.post('/api/dashboard', json=dict(op='preferences',bubbles=True)).status_code == 422
    client.post('/api/settings/',json={'settings':{'allowDuplicates':False}})
    data=client.get('/api/dashboard').json()
    assert not data['accounts']
    assert 'preferences' not in data
    created = client.post('/api/dashboard', json=dict(op='create', type='Checking', name='Cash', amount=25))
    assert created.is_success
    db.refresh(row)
    assert row.config['dashboard']['preferences'] == {'unrelated': 'keep'}


def test_dashboard_linked_trade_and_delete(api,monkeypatch):
    client, db=api
    monkeypatch.setattr("app.services.market_data.backfill_symbol", lambda kind, symbol: None)
    def write(**fields):
        res=client.post('/api/dashboard',json=fields)
        assert res.is_success,res.text
        return res.json()['key']
    cash=write(op='create',type='Checking',name='Checking',amount=100)
    group=write(op='create',type='Roth 401(k)',name='Retirement',stocks={'ABC':[1,12]})
    write(op='transaction',type='Buy',key=group,other=cash,amount=25,units=2,price=12.5,symbol='ABC')
    data=client.get('/api/dashboard').json()
    assert len(data['accounts'])==2
    tx=next(e for e in data['events'] if 'other' in e)
    assert data['accounts'][tx['other']]['key']==cash
    assert data['accounts'][tx['id']]['key']==group
    assert tx['amount']==25
    write(op='delete',key=tx['key'])
    assert len(client.get('/api/dashboard').json()['events'])==2
    write(op='transaction',key=group,type='Deposit',amount=4)
    res=client.post('/api/dashboard',json=dict(op='transaction',type='Buy',key=group,internal=True,amount=15,units=1,price=15,symbol='ABC'))
    assert res.status_code==409
    assert len(client.get('/api/dashboard').json()['events'])==3


def test_dashboard_payment_and_rollback(api):
    client,_=api
    def command(**fields):
        res=client.post('/api/dashboard',json=fields)
        assert res.is_success,res.text
        return res.json()['key']
    cash=command(op='create',type='Savings',name='Savings',amount=100)
    debt=command(op='create',type='Credit card',name='Credit',amount=60)
    command(op='transaction',type='Payment',key=debt,other=cash,amount=10)
    data=client.get('/api/dashboard').json()
    assert len(data['events'])==2
    payment=next(e for e in data['events'] if e['type']=='Payment')
    command(op='delete',key=payment['key'])
    assert len(client.get('/api/dashboard').json()['events'])==1
    assert next(i for i in client.get('/api/ledger/').json() if i['name']=='Credit')['value']==60


def test_dashboard_rate_and_cash_labels(api):
    client, _ = api
    url = '/api/dashboard'

    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()['key']

    key = write(op='create', name='Bank', type='Savings', apy=3)
    write(op='edit', key=key, name='Bank', apy=4.125)
    write(op='edit', key=key, name='Renamed')
    write(op='transaction', key=key, type='Deposit', amount=23, note='Statement')
    data = client.get(url).json()
    assert data['accounts'][0]['apy'] == 4.125
    event, = data['events']
    assert event['canClassify']
    for label in ('Interest', 'Dividend', 'Deposit'):
        write(op='classify', key=event['key'], type=label)
        assert client.get(url).json()['events'] == [{**event, 'type': label}]
    assert client.post(url, json=dict(op='classify', key=event['key'], type='Withdraw')).is_client_error
    write(op='transaction', key=key, type='Dividend', amount=2)
    other = write(op='create', name='Checking', type='Checking')
    write(op='transaction', key=key, type='Transfer', amount=1, other=other)
    events = client.get(url).json()['events']
    assert any(e['type'] == 'Dividend' for e in events)
    linked = next(e for e in events if 'other' in e)
    assert not linked['canClassify']
    assert client.post(url, json=dict(op='classify', key=linked['key'], type='Interest')).is_client_error


def test_equity_window_selects_last_regular_session_and_latest_duplicate(api):
    from datetime import UTC
    from app.models.equity import EquityHistory
    from app.models.ledger import LedgerItemType
    from app.services.intraday import intraday, millis

    _, db = api
    def stamp(hour, minute):
        return datetime(2026, 12, 11, hour, minute, tzinfo=UTC)

    for h, m, price in [(14, 29, 1), (14, 30, 2), (14, 30, 3), (21, 0, 4), (21, 1, 5)]:
        db.add(EquityHistory(ticker='XYZ', date=stamp(h, m), close_price=price))
    db.add(EquityHistory(ticker='XYZ', date=stamp(5, 0) + timedelta(days=3), close_price=99))
    db.commit()
    monday_premarket = stamp(14, 0) + timedelta(days=3)
    result = intraday(db, LedgerItemType.EQUITY, ['XYZ'], monday_premarket)
    assert result['start'] == millis(stamp(14, 30))
    assert result['end'] == millis(stamp(21, 0))
    assert result['prices']['XYZ'] == [[result['start'], 3], [result['end'], 4]]


def test_crypto_window_is_exactly_24_hours_across_dst(api):
    from datetime import UTC
    from app.models.crypto import CryptoHistory
    from app.models.ledger import LedgerItemType
    from app.services.intraday import intraday, millis

    _, db = api
    now = datetime(2026, 11, 1, 17, tzinfo=UTC)
    for minutes in (1441, 1440, 720, 0, -1):
        db.add(CryptoHistory(ticker='BTC', date=now-timedelta(minutes=minutes), close_price=10))
    db.commit()
    window = intraday(db, LedgerItemType.CRYPTO, ['BTC'], now)
    assert window['end'] == millis(now)
    assert window['end'] - window['start'] == 86400000
    assert len(window['prices']['BTC']) == 3


def test_equity_summer_and_early_close(api):
    from datetime import UTC
    from app.models.equity import EquityHistory
    from app.models.ledger import LedgerItemType
    from app.services.intraday import intraday, millis

    _, db = api
    for month, day, hour, length in [(6, 15, 13, 390), (11, 27, 14, 210)]:
        start = datetime(2026, month, day, hour, 30, tzinfo=UTC)
        db.add(EquityHistory(ticker='XYZ', date=start, close_price=10))
        db.commit()
        window = intraday(db, LedgerItemType.EQUITY, ['XYZ'], start+timedelta(hours=8))
        assert window['start'] == millis(start)
        assert window['end'] - window['start'] == length * 60000


def test_delete_account_group_and_settings(api, monkeypatch):
    from app.models.transaction import Transaction
    from app.services.dashboard import settings
    client, db = api
    monkeypatch.setattr("app.services.market_data.backfill_symbol", lambda kind, symbol: None)
    url = '/api/dashboard'
    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()['key']

    keep = write(op='create', name='Keep', type='Savings', amount=55)
    key = write(op='create', name='Portfolio', type='Brokerage', stocks={'ABC':[2, 12], 'XYZ':[1, 30]})
    write(op='transaction', key=key, type='Dividend', amount=50)
    write(op='transaction', key=key, type='Buy', symbol='ABC', amount=12, units=1, price=12, internal=True)
    write(op='delete_account', key=key)
    data = client.get(url).json()
    assert [a['key'] for a in data['accounts']] == [keep]
    assert len(data['events']) == db.query(Transaction).count() == 1
    assert data['events'][0]['amount'] == 55
    state = settings(db)[1]
    assert key not in state and not any(tag.startswith('tx') for tag in state)
    assert client.post(url, json=dict(op='delete_account', key=key)).status_code == 409


@pytest.mark.parametrize('dependency', ['goal', 'task', 'transfer', 'payment'])
def test_delete_account_dependencies(api, dependency):
    from app.models.scheduled_task import ScheduledTask, RecurrenceType
    client, db = api
    url = '/api/dashboard'
    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()['key']

    key = write(op='create', type='Checking', name='Bank', amount=100)
    blocked = [key]
    if dependency == 'goal':
        write(op='goal', key=key, name='Target', amount=500)
    elif dependency == 'task':
        db.add(ScheduledTask(user_id=1, title='Review', asset_id=int(key[1:]),
                             recurrence=RecurrenceType.ONE_TIME, next_due=datetime.now()))
        db.commit()
    elif dependency == 'transfer':
        other = write(op='create', type='Savings', name='Savings')
        write(op='transaction', type='Transfer', key=key, other=other, amount=40)
        blocked.append(other)
    else:
        other = write(op='create', type='Credit card', name='Card', amount=90)
        write(op='transaction', type='Payment', key=other, other=key, amount=15)
        blocked.append(other)
    before = client.get(url).json()
    for target in blocked:
        assert client.post(url, json=dict(op='delete_account', key=target)).status_code == 409
        assert client.get(url).json() == before


def test_rate_history_backdating_and_corrections(api):
    from app.services.books import today
    client, _ = api
    url = '/api/dashboard'
    day = lambda n: str(today() - timedelta(days=n))
    created = client.post(url, json=dict(op='create', name='Savings', type='Savings',
                                         day=day(60), amount=100, apy=4)).json()
    def edit(rate, n):
        return client.post(url, json=dict(op='edit', name='Savings', key=created['key'],
                                          apy=rate, apyEffective=day(n)))

    before = client.get(url).json()
    assert edit(3.5, 10).is_success
    assert edit(3.8, 30).is_success
    assert edit(3.75, 30).is_success
    assert edit(4.5, 61).status_code == 409
    assert edit(4, -1).status_code == 409
    after = client.get(url).json()
    assert before['events'] == after['events']
    assert after['accounts'][0]['apy'] == 3.5
    assert after['accounts'][0]['apyHistory'] == {day(60):4, day(30):3.75, day(10):3.5}


def test_card_statement_links(api):
    client, _ = api
    def write(op, expected=200, **data):
        response = client.post('/api/dashboard', json=dict(op=op, **data))
        assert response.status_code == expected, response.text
        return response.json().get('key')
    def events():
        return client.get('/api/dashboard').json()['events']
    card = write('create', name='Card', type='Credit card', day='2026-01-01')
    bank = write('create', name='Bank', type='Checking', amount=500, day='2026-01-01')
    write('transaction', key=card, type='Statement', amount=75, day='2026-01-10')
    bill = next(e['key'] for e in events() if e['type']=='Statement')
    write('transaction', key=card, type='Charge', amount=40, day='2026-01-11')
    def pay(amount, status=200):
        write('transaction', status, key=card, type='Payment', amount=amount, statement=bill,
              day='2026-02-01', other=bank)
    pay(25)
    payment = next(e for e in events() if e['type']=='Payment')
    assert payment['statement']==bill and 'other' in payment
    before = events()
    pay(51,409)
    write('delete',409,key=bill)
    assert events()==before
    write('link_payment', key=card, payment=payment['key'])
    assert 'statement' not in next(e for e in events() if e['type']=='Payment')
    write('link_payment', key=card, payment=payment['key'], statement=bill)
    assert events()==before
    pay(50)
    pay(1,409)
    assert sorted(i['value'] for i in client.get('/api/ledger/').json())==[40,425]


def test_income_sources_and_atomic_batch(api):
    client, _ = api
    def write(op, status=200, **data):
        response = client.post('/api/dashboard', json=dict(op=op, **data))
        assert response.status_code == status, response.text
        return response.json().get('key')
    def events():
        return client.get('/api/dashboard').json()['events']
    bank = write('create', name='Bank', type='Checking')
    savings = write('create', name='Savings', type='Savings')
    write('transaction', key=bank, type='Paycheck', source=' ACME ', amount=500, note='keep')
    write('transaction', key=savings, type='Deposit', amount=250)
    write('transaction', key=bank, type='Transfer', other=savings, amount=20)
    before=events()
    assert before[0]['source']=='ACME' and before[0]['type']=='Paycheck'
    keys=[e['key'] for e in before if e['canClassify']]
    linked=next(e for e in before if e['type']=='Transfer')
    assert len(keys)==2
    for bad in (linked['key'],keys[0],'t999999','invalid'):
        write('classify',409,keys=keys+[bad],type='Other income')
    assert events()==before
    write('classify',409,keys=keys,type='Freelance / Contract')
    assert events()==before
    write('classify',keys=keys,type='Freelance / Contract',source=' acme ')
    assert [e['source'] for e in events() if e['canClassify']]==['ACME','ACME']
    write('classify',keys=keys,type='Paycheck',source='Employer')
    assert sum(e['amount'] for e in events() if e['source']=='Employer')==750
    write('classify',key=keys[0],type='Other income',source='Client')
    assert events()[0]['source']=='Client'
    change={'from':'Client','to':'Employer'}
    write('rename_source',409,**change)
    write('rename_source',merge=True,**change)
    write('rename_source',**{'from':'Employer','to':' North   Studio '})
    assert [e['source'] for e in events() if e['canClassify']]==['North Studio']*2
    for kind in ('Rental income','Business income','Paycheck','Freelance / Contract'):
        write('transaction',409,key=bank,type=kind,amount=10,source='   ')
        write('classify',keys=keys,type=kind)
        assert events()[0]['type']==kind
    write('classify',keys=keys,type='Gift',source='')
    assert events()[0]['source']==''
    write('classify',keys=keys,type='Deposit')
    assert all(not e['source'] for e in events())
    assert events()[0]['note']=='keep'
    assert sorted(i['value'] for i in client.get('/api/ledger/').json())==[270,480]


def test_dashboard_checks_quotes_without_building_unchanged_snapshots(api, monkeypatch):
    from app.models.crypto import CryptoHistory
    from app.models.equity import EquityHistory

    client, db = api
    path = "/api/dashboard"
    version = client.get(path).json()["quoteVersion"]
    for model in (EquityHistory, CryptoHistory):
        with monkeypatch.context() as patch:
            patch.setattr("app.routes.dashboard.snapshot", lambda _: pytest.fail("rebuilt snapshot"))
            assert client.get(path, params={"since_quotes": version}).status_code == 204
        db.add(model(ticker="ABC", date=datetime(2026, 12, 17, 17, 24), close_price=10))
        db.commit()
        fresh = client.get(path, params={"since_quotes": version}).json()
        assert fresh["quoteVersion"] != version
        version = fresh["quoteVersion"]
    assert client.get(path).json()["quoteVersion"] == version


def test_bucket_transfer_and_history(api):
    client, session = api

    def post(**data):
        res = client.post("/api/dashboard", json=data)
        assert res.is_success, res.text
        return res.json()["key"]

    def read():
        session.expire_all()
        return client.get("/api/dashboard").json()

    src, dest = [
        post(op="create", name=kind, type=kind, amount=200, day="2025-01-01")
        for kind in ("Checking", "Savings")
    ]
    for key in (src, dest):
        post(op="bucket", key=key, action="create", name="Travel", amount=100, day="2025-01-02")
    post(op="bucket", key=src, action="move", origin=1, target=0, amount=10)
    post(op="bucket", key=src, action="edit", bucket=1, name="Bills")
    assert len(read()["events"]) == 2
    post(op="transaction", key=src, type="Transfer", other=dest, amount=25,
         parts=[[1, -2500]], otherParts=[[1, 1750], [0, 750]])
    data = read()
    assert data["accounts"][0]["buckets"]["items"][0]["name"] == "Bills"
    event = next(e for e in data["events"] if e["type"] == "Transfer")
    assert event["parts"] == [[1, -2500]]
    assert event["otherParts"] == [[1, 1750], [0, 750]]
    post(op="bucket", key=dest, action="archive", bucket=1)
    assert read()["accounts"][1]["buckets"]["moves"][-1]["amount"] == 11750
    post(op="bucket", key=dest, action="restore", bucket=1)
    assert not read()["accounts"][1]["buckets"]["items"][0].get("closed")
    post(op="archive_account", key=dest, closed=True)
    assert read()["accounts"][1]["closed"]
    post(op="archive_account", key=dest, closed=False)
    assert not read()["accounts"][1]["closed"]
    post(op="bucket", key=dest, action="delete", bucket=1)
    data = read()
    assert data["accounts"][1]["buckets"]["items"] == []
    assert next(e for e in data["events"] if e["type"] == "Transfer")["otherParts"] == [[0,2500]]
    post(op="delete", key=event["key"])
    assert len(read()["events"]) == 2


def test_bucket_rejects_overdraft_and_invalid_split_atomically(api):
    client, _ = api

    def post(status=200, **data):
        res = client.post("/api/dashboard", json=data)
        assert res.status_code == status, res.text
        return res.json().get("key")

    key = post(op="create", type="Physical cash", name="Wallet", amount=100, day="2025-01-01")
    dest = post(op="create", type="Savings", name="Bank", day="2025-01-01")
    post(op="bucket", key=key, action="create", name="Trip", amount=80, day="2025-02-01")
    post(409, op="transaction", key=key, type="Withdraw", amount=30, day="2025-01-31")
    post(409, op="transaction", key=key, type="Withdraw", amount=81, parts=[[1,-8100]])
    post(409, op="transaction", key=key, type="Deposit", amount=1, parts=[[1,99]])
    post(409, op="transaction", key=key, type="Transfer", amount=1, other=dest, otherParts=[[1,100]])
    post(409, op="transaction", key=key, type="Interest", amount=1, parts=[[1,100]])
    post(409, op="bucket", key=key, action="move", origin=0, target=1, amount=21)
    events = client.get("/api/dashboard").json()["events"]
    assert len(events) == 1
    post(409, op="delete", key=events[0]["key"])
    post(op="transaction", key=key, type="Interest", amount=1)
    assert len(client.get("/api/dashboard").json()["events"]) == 2


def test_goal_tracking_lifecycle(api):
    client, session = api

    def goal(action, previous=None, status=200, **fields):
        payload = dict(action=action, **fields)
        if previous:
            payload.update(id=previous["id"], revision=previous["revision"])
        res = client.post("/api/dashboard/goals", json=payload)
        assert res.status_code == status, res.text
        session.expire_all()
        return res.json()

    def read():
        return client.get("/api/dashboard").json()

    def write(**data):
        res = client.post("/api/dashboard", json=data)
        assert res.is_success, res.text
        return res.json()["key"]

    a = write(op="create", name="Cash", type="Savings", amount=500)
    b = write(op="create", name="Wallet", type="Physical cash", amount=10)
    write(op="bucket", action="create", key=a, name="Travel", amount=200)
    before = read()
    link = a + ":1"
    goal("save", name="Overlap", amount=300, links=[a, link], status=409)
    goal("save", name="Missing", amount=100, links=[a + ":2"], status=409)
    saved = goal("save", name="Trip", amount=210, links=[link, b], priority=0, pace=25)
    assert saved["first"] == before["today"]
    record = read()["goals"][0]
    assert record["due"] is None and record["links"] == [link, b]
    assert record["p"] == 0 and record["pace"] == 25
    for payload in [dict(op="delete_account", key=b),
                    dict(op="bucket", key=a, action="delete", bucket=1)]:
        assert client.post("/api/dashboard", json=payload).status_code == 409
    write(op="bucket", action="move", key=a, origin=1, target=0, amount=10)
    goal("fulfill", saved, status=409)
    assert read()["goals"][0]["first"] == saved["first"]
    write(op="bucket", action="move", key=a, origin=0, target=1, amount=10)
    finished = goal("fulfill", saved)
    assert read()["goals"][0]["frozen"] == 210
    goal("delete", saved, status=409)
    archived = goal("archive", finished)
    assert read()["goals"][0]["archived"]
    restored = goal("restore", archived)
    assert not read()["goals"][0]["archived"]
    goal("delete", restored)
    after = read()
    assert after["goals"] == []
    assert after["events"] == before["events"]
    assert after["accounts"][0]["buckets"]["items"] == before["accounts"][0]["buckets"]["items"]


def test_manual_goal_years_and_legacy_metrics(api):
    from app.models.goal import Goal, GoalType, TermLength
    from app.services.books import today

    client, session = api
    for metric in ["NET_WORTH", "TOTAL_INVESTMENTS", "TOTAL_ASSETS", "UNKNOWN"]:
        session.add(Goal(user_id=1, goal_type=GoalType.TARGET_BALANCE, title=metric,
                         term_length=TermLength.LONG_TERM, linked_metric=metric,
                         target_amount=500, target_date=datetime(2030, 1, 1)))
    session.commit()

    def read():
        return client.get("/api/dashboard").json()["goals"]

    assert [x["kind"] for x in read()] == ["worth", "invest", "assets", "review"]
    assert session.query(Goal).filter(Goal.tracking.isnot(None)).count() == 0
    url = "/api/dashboard/goals"
    payload = dict(action="save", name="Annual", kind="manual", annual=True, amount=100)
    g = client.post(url, json=payload).json()
    for amount, day in [(100, f"{today().year - 1}-12-31"), (20, str(today()))]:
        result = client.post(url, json=dict(action="add", amount=amount, day=day,
                                             id=g["id"], revision=g["revision"]))
        assert result.is_success, result.text
        g = result.json()
    assert not g["first"] and len(read()[-1]["entries"]) == 2
    payload.update(id=g["id"], revision=g["revision"], amount=20, name="Updated")
    g = client.post(url, json=payload).json()
    assert g["first"] == str(today()) and read()[-1]["name"] == "Updated"
    assert client.delete("/api/goals/" + str(g["id"])).is_success
    assert session.query(Goal).filter(Goal.tracking.isnot(None)).count() == 0
    assert len(read()) == 4


def test_observed_goal_survives_balance_drop(api):
    client, _ = api
    url = "/api/dashboard"
    account = client.post(url, json=dict(op="create", type="Savings", name="Cash", amount=100))
    key = account.json()["key"]
    goal = client.post(url + "/goals", json=dict(action="save", kind="worth", name="Worth",
                                                amount=150)).json()
    assert not goal["first"]
    for kind in ("Deposit", "Withdraw"):
        result = client.post(url, json=dict(op="transaction", key=key, type=kind, amount=50))
        assert result.is_success
        if kind == "Deposit":
            response = client.post(url + "/goals", json=dict(action="observe", id=goal["id"],
                                                              revision=goal["revision"]))
            assert response.is_success and response.json()["first"]
    snapshot = client.get(url).json()
    assert snapshot["goals"][0]["first"] == snapshot["today"]
    assert not snapshot["goals"][0]["fulfilled"]
    assert len(snapshot["events"]) == 3


def test_constellation_map_and_goal_lifecycle(api):
    client, _ = api
    url = "/api/dashboard"
    initial = client.get(url).json()
    assert initial["constellations"] == {"revision": 0, "graph": {}}
    assert initial["goals"] == []
    goal = dict(action="save", kind="manual", name="Target", amount=10)
    existing = client.post(url + "/goals", json=goal).json()["id"]
    first = dict(id=1, name="Start", kind="goal", goalId=existing, icon="star", paths=[0], parents=[])
    last = dict(id=2, name="End", kind="goal", icon="flag", paths=[0], parents=[dict(id=1, hard=True)])
    graph = dict(paths=[["Path", "#abcdef"]], nodes=[first, last])
    command = dict(graph=graph, revision=0, create=goal, milestone=2)
    post = url + "/constellations"
    assert client.post(post, json=command).is_success
    assert client.post(post, json=command).status_code == 409
    snapshot = client.get(url).json()
    assert len(snapshot["goals"]) == 2
    created = next(g for g in snapshot["goals"] if g["constellation"])
    assert created["id"] != existing and created["icon"] == "flag"
    saved = snapshot["constellations"]
    assert saved["graph"]["nodes"][1]["goalId"] == created["id"]
    first["parents"] = [dict(id=2, hard=True)]
    assert client.post(post, json=dict(graph=graph, revision=saved["revision"])).status_code == 422
    delete = dict(action="delete", id=created["id"], revision=created["revision"])
    assert client.post(url + "/goals", json=delete).is_success
    final = client.get(url).json()
    assert final["constellations"]["graph"]["nodes"][1]["goalId"] is None
    assert not final["goals"][0]["constellation"]


def test_single_balance_and_portfolio_share_account_ownership(api):
    from app.models.account import Account
    from app.models.ledger import LedgerItem

    client, session = api
    session.query(User).delete()
    session.commit()
    for typ in ("Savings", "Brokerage"):
        result = client.post("/api/dashboard", json=dict(op="create", type=typ, name=typ,
                                                        bank="Bank", amount=50))
        assert result.is_success, result.text
    rows = session.query(LedgerItem).order_by(LedgerItem.id).all()
    assert [r.account.account_type for r in rows] == ["Savings", "Brokerage"]
    assert all("account_id" not in r.attributes and r.account.bank == "Bank" for r in rows)
    assert session.query(Account).count() == 2
    assert client.get("/api/dashboard").json()["accounts"][0]["key"].startswith("a")


def test_dashboard_task_occurrences_and_templates(api):
    client, db = api
    path = "/api/dashboard"

    def rows():
        return client.get(path).json()["tasks"]

    def save(draft, op="save_task"):
        return client.post(path, json={"op": op, "draft": draft})

    assert rows() == []
    task = dict(title="Review", date="2026-01-31", repeat="Monthly", priority="High",
                checks=[{"name": "Verify", "done": True}], amount=12.93)
    assert save(task).is_success
    [first] = rows()
    assert first["date"] == task["date"] and first["amount"] == 12.93
    complete = dict(task, id=first["id"], revision=first["revision"],
                    nextDate="2026-02-28", done=True)
    assert save(complete).is_success
    assert save(complete).status_code == 409
    advance_completed_tasks(db)
    old, current = rows()
    assert old["done"] and old["advanced"] and not current["done"]
    assert current["date"] == "2026-02-28" and current["anchor"] == 31
    assert not current["checks"][0]["done"]
    reopen = dict(task, id=old["id"], revision=old["revision"])
    assert save(reopen).is_success
    assert save(dict(complete, revision=rows()[0]["revision"])).is_success
    assert len(rows()) == 2
    paused = dict(task, id=current["id"], revision=1, paused=True, date=current["date"])
    assert save(paused).is_success
    assert rows()[1]["paused"]
    assert save(dict(paused, revision=2), "delete_task").is_success
    assert len(rows()) == 1
    assert save(dict(task, template=True)).is_success
    assert rows()[1]["template"]
    assert save(dict(task, account="i99999")).status_code == 409
    assert save(dict(task, amount=-1)).status_code == 422
    assert len(rows()) == 2


def test_desktop_and_http_share_task_writes(api):
    import asyncio
    import json

    import httpx

    from desktop import dispatch

    client, _ = api
    path = "/api/dashboard"

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                    base_url="http://local") as native:
            response = await dispatch(native, {"path": path, "payload": {
                "op": "save_task", "draft": {"title": "Verify", "date": "2027-06-20"}
            }})
            assert response["status"] == 200
            snapshot = await dispatch(native, {"path": path})
            return json.loads(snapshot["body"])["tasks"]

    tasks = asyncio.run(run())
    assert tasks == client.get(path).json()["tasks"]
    assert tasks[0]["title"] == "Verify"


def test_task_links_survive_legacy_account_routes(api):
    client, _ = api
    path = "/api/dashboard"
    cash = client.post(path, json=dict(op="create", type="Checking", name="Cash")).json()["key"]
    group = client.post("/api/accounts/", json={"name": "Investments"}).json()["id"]
    draft = dict(title="Transfer", date="2027-01-31", action="Transfer",
                 account=f"a{group}", other=cash)
    assert client.post(path, json=dict(op="save_task", draft=draft)).is_success
    assert client.delete(f"/api/ledger/{cash[1:]}").status_code == 409
    assert client.delete(f"/api/accounts/{group}").status_code == 409
    assert client.delete("/api/ledger/all").status_code == 409
    assert len(client.get(path).json()["accounts"]) == 2


def test_concurrent_task_completion_creates_one_successor(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from fastapi import BackgroundTasks, HTTPException

    from app.routes.dashboard import write
    from app.schemas.dashboard import Command
    from app.services.tasks import owned

    engine = create_engine(f"sqlite:///{tmp_path / 'tasks.db'}")
    event.listen(engine, "connect", enforce_foreign_keys)
    Base.metadata.create_all(engine)
    draft = dict(title="Review", date="2026-01-31", repeat="Monthly")
    start = Barrier(2)

    def complete():
        with Session(engine, autoflush=False) as db:
            start.wait(timeout=5)
            try:
                write(Command(op="save_task", draft=draft), BackgroundTasks(), db)
                return 200
            except HTTPException as exc:
                return exc.status_code

    try:
        with Session(engine) as db:
            write(Command(op="save_task", draft=draft), BackgroundTasks(), db)
            draft.update(id=owned(db).one().id, revision=1, done=True, nextDate="2026-02-28")
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(complete) for _ in range(2)]
            assert sorted(f.result() for f in futures) == [200, 409]
        with Session(engine) as db:
            assert owned(db).filter_by(completed=False).one().next_due == datetime(2026, 2, 28)
    finally:
        engine.dispose()


def test_international_portfolios_and_institution_names(api, monkeypatch):
    client, _ = api
    monkeypatch.setattr("app.services.market_data.backfill_symbol", lambda kind, symbol: None)

    def submit(**fields):
        result = client.post("/api/dashboard", json=fields)
        assert result.is_success, result.text
        return result.json()["key"]

    def accounts():
        return {row["key"]: row for row in client.get("/api/dashboard").json()["accounts"]}

    keys = []
    for kind, bank in [
        ("Education", "  Crédit   Local "),
        ("Retirement", "crédit local"),
        ("Roth IRA", "CRÉDIT LOCAL"),
    ]:
        keys.append(submit(op="create", name=kind, type=kind, bank=bank, stocks={"ABC": [1, 12]}))
    rows = accounts()
    assert [rows[k]["type"] for k in keys] == ["Education", "Retirement", "Retirement"]
    assert all(rows[k]["bank"] == "Crédit Local" for k in keys)
    events = client.get("/api/dashboard").json()["events"]
    assert {e["id"] for e in events if e.get("symbol") == "ABC"} == {rows[k]["id"] for k in keys}
    submit(op="edit", key=keys[0], name="Education", bank="  ")
    assert accounts()[keys[0]]["bank"] == ""


def test_native_transfer_preserves_both_legs_and_reversal(api):
    client, _ = api

    def post(**args):
        return client.post("/api/dashboard", json=args)

    usd = post(op="create", name="Cash", type="Checking", amount=100).json()["key"]
    inr = post(op="create", name="Saving", type="Savings", currency="INR").json()["key"]
    assert post(op="create", name="Market", type="Brokerage", currency="INR").status_code == 409
    transfer = dict(op="transaction", type="Transfer", key=usd, other=inr, amount=25)
    assert post(**transfer).status_code == 409
    assert post(**transfer, received=2230).is_success
    snapshot = client.get("/api/dashboard").json()
    assert {a["key"]: a["currency"] for a in snapshot["accounts"]} == {usd: "USD", inr: "INR"}
    event = next(e for e in snapshot["events"] if e["type"] == "Transfer")
    assert (event["amount"], event["received"]) == (25, 2230)
    assert post(op="edit", key=inr, name="New name").is_success
    assert post(op="delete", key=event["key"]).is_success
    after = client.get("/api/dashboard").json()
    assert next(a for a in after["accounts"] if a["key"] == inr)["currency"] == "INR"
    assert len(after["events"]) == 1


def test_fx_goal_uses_usd_and_legacy_totals_do_not_sum_different_units(api):
    client, _ = api
    dashboard = "/api/dashboard"
    account = client.post(
        dashboard, json=dict(op="create", name="Savings", type="Savings", currency="INR", amount=900)
    ).json()["key"]
    assert client.get("/api/market/portfolio-value").status_code == 409
    goal = client.post(
        dashboard + "/goals",
        json=dict(action="save", name="Target", amount=20, kind="links", links=[account],
                  rates={"INR": 90}),
    ).json()
    assert not goal["first"]
    confirm = dict(action="fulfill", id=goal["id"], revision=goal["revision"])
    assert client.post(dashboard + "/goals", json=confirm).status_code == 409
    assert client.post(dashboard + "/goals", json={**confirm, "rates": {"INR": 90}}).status_code == 409
    assert client.post(dashboard + "/goals", json={**confirm, "rates": {"INR": 45}}).is_success


def test_fx_import_never_overwrites_existing_rates(api):
    from app.services.books import today

    client, _ = api
    d = today().isoformat()
    for value in (90, 100):
        response = client.post(
            "/api/dashboard/rates", json={"code": "INR", "start": d, "legacy": {d: value}}
        )
        assert response.json() == {"rates": {d: 90}, "ok": True}


def test_startup_fx_reads_stale_or_empty_cache_without_network(api, monkeypatch):
    import httpx

    def unexpected(*args, **kwargs):
        raise AssertionError("startup must not contact the rate provider")

    client, _ = api
    monkeypatch.setattr(httpx, "get", unexpected)
    path = "/api/dashboard/rates"
    query = {"code": "INR", "start": "2020-01-01", "cached_only": True}
    assert client.post(path, json=query).json() == {"rates": {}, "ok": False}
    old = {"2020-01-02": 71}
    client.post(path, json={**query, "legacy": old, "import_only": True})
    assert client.post(path, json=query).json() == {"rates": old, "ok": True}


@pytest.mark.parametrize("kind", ["EQUITY", "CRYPTO"])
def test_dashboard_quote_time_matches_live_price_not_daily_chart(api, monkeypatch, kind):
    from app.models.crypto import CryptoHistory
    from app.models.equity import EquityHistory
    from app.services.books import today

    client, db = api
    create_position(client, monkeypatch, kind)
    model = EquityHistory if kind == "EQUITY" else CryptoHistory
    assert client.get("/api/dashboard").json()["latest"] is None
    day = datetime.combine(today(), datetime.min.time())
    live = day + timedelta(hours=20, minutes=35)
    db.add_all([
        model(ticker="TEST", date=live, interval="5m", close_price=105),
        model(ticker="TEST", date=day + timedelta(hours=5), interval="1d", close_price=102),
        model(ticker="OTHER", date=live + timedelta(minutes=5), interval="5m", close_price=110),
    ])
    db.commit()
    data = client.get("/api/dashboard").json()
    assert data["latest"] == live.isoformat() + "Z"
    assert data["quotes"]["TEST"] == 105
    assert data["prices"]["TEST"][-1] == [day.date().isoformat(), 102]


def test_income_schedule_lifecycle(api):
    client, _ = api
    url = "/api/dashboard"

    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()["key"]

    def read():
        return client.get(url).json()

    key = write(op="create", name="Bank", type="Checking")
    day = read()["today"]
    draft = dict(account=key, date=day, source="Work", type="Paycheck",
                 amount=100, variable=True, repeat="Monthly")
    for bad in [dict(auto=True), dict(amount=0), dict(source=" "), dict(type="Interest")]:
        assert client.post(url, json=dict(op="save_orbit", schedule={**draft, **bad})).is_error
    write(op="save_orbit", schedule=draft)
    data = read()
    assert not data["tasks"] and not data["events"]
    schedule, = data["orbits"]
    link = dict(scheduleId=schedule["id"], expected=day)
    assert client.post(url, json=dict(op="archive_account", key=key, closed=True)).is_error
    assert client.post(url, json=dict(op="record_orbit", **link)).is_error
    write(op="record_orbit", actual=87.54, **link)
    assert client.post(url, json=dict(op="record_orbit", actual=87.54, **link)).is_error
    write(**{"op": "rename_source", "from": "Work", "to": "Company"})
    data = read()
    event, = data["events"]
    schedule, = data["orbits"]
    assert event["amount"] == 87.54 and schedule["amount"] == 100
    assert event["source"] == schedule["source"] == "Company"
    assert event["recurring"] and event["orbitId"] == schedule["id"]
    link["expected"] = schedule["date"]
    write(op="pause_orbit", paused=True, **link)
    assert read()["orbits"][0]["paused"]
    write(op="pause_orbit", paused=False, **link)
    write(op="skip_orbit", **link)
    link["expected"] = read()["orbits"][0]["date"]
    assert link["expected"] > schedule["date"]
    write(op="delete_orbit", **link)
    assert not read()["orbits"] and read()["events"] == [event]


def test_auto_income_catchup(api, monkeypatch):
    from app.services import income_schedules

    client, _ = api
    url = "/api/dashboard"
    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()["key"]

    start = datetime(2024, 1, 31).date()
    monkeypatch.setattr(income_schedules, "today", lambda: start)
    key = write(op="create", name="Savings", type="Savings", day=str(start))
    draft = dict(account=key, date=str(start), source="Job", type="Paycheck",
                 amount=50, auto=True, repeat="Monthly")
    write(op="save_orbit", schedule=draft)
    assert len(client.get(url).json()["events"]) == 1
    monkeypatch.setattr(income_schedules, "today", lambda: datetime(2024, 3, 31).date())
    write(op="process_orbits")
    write(op="process_orbits")
    data = client.get(url).json()
    assert sorted(e["date"] for e in data["events"]) == ["2024-01-31", "2024-02-29", "2024-03-31"]
    assert data["orbits"][0]["date"] == "2024-04-30"


def test_link_past_income_across_accounts(api):
    client, _ = api
    url = "/api/dashboard"

    def read():
        return client.get(url).json()

    def write(**fields):
        response = client.post(url, json=fields)
        assert response.is_success, response.text
        return response.json()["key"]

    bank = write(op="create", name="New bank", type="Checking")
    old = write(op="create", name="Old bank", type="Savings")
    day = read()["today"]
    for source in ("Job", "Other"):
        write(op="save_orbit", schedule=dict(account=bank, source=source, type="Paycheck",
                                             date=day, repeat="Monthly", amount=500))
    write(op="transaction", key=bank, type="Paycheck", source="Job", amount=500)
    write(op="transaction", key=old, type="Freelance / Contract", source="Old client",
          amount=120, note="Earlier work")
    write(op="transaction", key=old, type="Deposit", amount=10)
    before = read()
    keys = {e["type"]: e["key"] for e in before["events"]}
    a, b = keys["Paycheck"], keys["Freelance / Contract"]
    ids = {o["source"]: o["id"] for o in before["orbits"]}
    link = dict(op="link_orbit", scheduleId=ids["Job"], expected=day)
    for invalid in [[a, keys["Deposit"]], [a, a], [a, "t9999"], ["bad"]]:
        assert client.post(url, json=dict(**link, keys=invalid)).is_error
        assert read()["events"] == before["events"]
    write(**link, keys=[a, b])
    after = read()
    assert after["orbits"] == before["orbits"]
    assert after["accounts"] == before["accounts"]
    assert after["events"] == [
        {**e, "recurring": True, "orbitId": ids["Job"]} if e["key"] in (a,b) else e
        for e in before["events"]
    ]
    for change in [dict(keys=[a]), dict(unlinkKeys=[b])]:
        assert client.post(url, json={**link, **change, "scheduleId": ids["Other"]}).is_error
    write(**link, unlinkKeys=[a])
    write(**link, keys=[a], unlinkKeys=[b])
    write(**link, unlinkKeys=[a])
    assert read()["events"] == before["events"]
    assert read()["orbits"] == before["orbits"]


def test_north_star_budget_isolation_and_revision(api):
    client, _ = api
    url = "/api/dashboard"
    initial = client.get(url).json()
    assert initial["planner"] == {"revision": 0, "months": {}, "templates": []}
    row = dict(id="r", name="Savings", value=20, percent=True, spent=12)
    income = dict(id="p", name="Work", plan=200, received=0, orbit="stable")
    budget = dict(currency="EUR", track=True, rows=[row], income=[income])
    payload = dict(revision=0, months={"2026-11": budget}, templates=[
        dict(id="template", name="Typical", budget=budget)
    ])
    assert client.post(url + "/planner", json=payload).json() == {"revision": 1}
    assert client.post(url + "/planner", json=payload).status_code == 409
    invalid = {**payload, "revision": 1, "months": {"2026-13": budget}}
    assert client.post(url + "/planner", json=invalid).status_code == 422
    saved = client.get(url).json()
    assert saved["planner"] == {**payload, "revision": 1}
    assert saved["events"] == initial["events"]
    assert saved["accounts"] == initial["accounts"]


def test_ended_schedules_preserve_history_without_catchup(api, monkeypatch):
    from app.services import income_schedules

    client, _ = api
    url = "/api/dashboard"

    def read():
        return client.get(url).json()

    def post(op, *, reject=False, **fields):
        response = client.post(url, json=dict(op=op, **fields))
        if reject:
            assert response.status_code == 409, response.text
        else:
            assert response.is_success, response.text
            return response.json()["key"]

    day = read()["today"]
    tomorrow = str(datetime.fromisoformat(day).date() + timedelta(days=1))
    bank = post("create", name="Bank", type="Checking")
    post("transaction", key=bank, type="Paycheck", amount=23, source="Former job")
    before = read()
    key = before["events"][0]["key"]
    draft = dict(account=bank, type="Paycheck", source="Former job", amount=23,
                 repeat="Weekly", ended=True, date="2021-04-01")
    for bad in (dict(auto=True), dict(date=tomorrow)):
        post("save_orbit", schedule={**draft, **bad}, reject=True)
    post("save_orbit", schedule=draft)
    old, = read()["orbits"]
    assert old["endedOn"] == draft["date"] and not old["paused"] and not old["auto"]
    ref = dict(scheduleId=old["id"], expected=old["date"])
    post("process_orbits")
    for op in ["record_orbit", "pause_orbit", "skip_orbit", "end_orbit"]:
        post(op, **ref, reject=True)
    assert read()["events"] == before["events"]
    post("link_orbit", keys=[key], **ref)
    linked = read()["events"]
    assert linked[0]["orbitId"] == old["id"]
    post("archive_account", key=bank, closed=True)
    active = {**draft, "ended": False, "date": tomorrow, "auto": True}
    post("reactivate_orbit", **ref, schedule=active, reject=True)
    post("archive_account", key=bank, closed=False)
    post("reactivate_orbit", **ref, schedule=active)
    current, = read()["orbits"]
    assert current["id"] == old["id"] and not current.get("endedOn")
    assert current["date"] == tomorrow and read()["events"] == linked
    ref["expected"] = tomorrow
    post("end_orbit", **ref, day=tomorrow, reject=True)
    post("end_orbit", **ref, day=day)
    monkeypatch.setattr(income_schedules, "today", lambda: datetime.fromisoformat(tomorrow).date())
    post("process_orbits")
    assert read()["events"] == linked
    post("link_orbit", unlinkKeys=[key], **ref)
    assert read()["events"] == before["events"]
