import json
import sqlite3
from contextlib import closing

import pytest
from sqlalchemy import create_engine

from app.storage import initialize


def setup_database(path):
    engine = create_engine(f"sqlite:///{path}")
    try:
        initialize(engine)
    finally:
        engine.dispose()


def test_refuse_old_schema_before_any_writes(tmp_path):
    path = tmp_path / "old.db"
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE ledger_items(id INTEGER PRIMARY KEY)")
    before = path.read_bytes()
    with pytest.raises(RuntimeError, match="alpha.5"):
        setup_database(path)
    assert before == path.read_bytes()


@pytest.fixture
def source_path(tmp_path):
    path = tmp_path / "source.db"
    setup_database(path)
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript("""
        INSERT INTO users(id) VALUES(1);
        PRAGMA user_version=0;
        INSERT INTO accounts(id,user_id,name) VALUES(7,1,'Archive');
        INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
            is_liability,attributes)
          VALUES (3,7,1,'Cash','CASH_CHECKING',10.01,1,0,'{}');
        INSERT INTO transactions(id,ledger_item_id,trade_type,shares,price,date)
          VALUES (8,3,'DEPOSIT','10.01','1','2025-07-01');
        INSERT INTO goals(id,user_id,title,goal_type,term_length,target_amount,
            target_date,linked_item_id)
          VALUES (4,1,'Save','TARGET_BALANCE','LONG_TERM',100,'2027-01-01',3);
        UPDATE goals SET tracking='{"links":["a7"]}',revision=2;
        INSERT INTO accounts(id,user_id,name,portfolio) VALUES(8,1,'Bank',0);
        INSERT INTO lumen_records(entity,local_id,revision,deleted) VALUES('goal_tracking',4,3,1);
        INSERT INTO constellation_maps VALUES(1,3,'{"paths":[["Test","#123abc"]],
            "nodes":[{"goalId":4,"name":"G","kind":"goal","icon":"gift",
            "paths":[0],"id":1,"parents":[]}]}');
        INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
            is_liability,attributes)
          VALUES(12,8,1,'Bank','CASH_SAVINGS',30,1,0,'{"apy":2}');
        INSERT INTO user_settings(id,user_id,config) VALUES
          (1,1,'{"dashboard":{"a7":{"type":"Brokerage"},
            "i12":{"bank":"Institution","type":"Savings"},"tx8":{"note":"Travel"}}}');
        INSERT INTO crypto_history(ticker,date,close_price) VALUES('BTC','2025-01-01',12);
        """)
    setup_database(path)
    assert not (tmp_path / ".lumen-backups").exists()
    return path


def test_portable_snapshot_maps_nested_links_and_preserves_revisions(source_path, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    with closing(sqlite3.connect(source_path)) as source:
        source.executescript("""
            UPDATE users SET hashed_password='excluded secret';
            INSERT INTO accounts(id,user_id,name,portfolio) VALUES(9,1,'Card',0);
            INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
            is_liability,attributes)
                VALUES (22,9,1,'Card','CREDIT_CARD',0,1,1,
                '{"lumen_opening":1,"lumen_events":[{"key":"m1","cashTx":9,"funding":3,
                  "type":"Payment","date":"2025-07-02","amount":1}]}');
            INSERT INTO scheduled_tasks(id,user_id,title,recurrence,next_due,asset_id)
                VALUES (55,1,'Task','ONE_TIME','2027-01-01',22);
            INSERT INTO transactions(id,ledger_item_id,trade_type,shares,price,date)
                VALUES (9,3,'WITHDRAW','1','1','2025-07-02');
            UPDATE holdings SET value=9.01 WHERE id=3;
            UPDATE user_settings SET config=json_set(config,
               '$.dashboard.tx9',json('{"hidden":"m1"}'),
               '$.dashboard.i12.buckets',json('{"items":[{"key":8,"name":"Trip",
               "created":"2025-07-01"}],"moves":[],"next":9}'));
            INSERT INTO goals(id,user_id,title,goal_type,term_length,target_amount,
                target_date,tracking) VALUES(5,1,'Travel','TARGET_BALANCE','LONG_TERM',
                100,'2027-01-01','{"links":["a7","i12:8"]}');
            INSERT INTO accounts(id,user_id,name) VALUES (10,1,'New account');
        """)
        payload = export_snapshot(source)
        encoded = json.dumps(payload)
        for excluded in (
            "excluded secret",
            "last_market_eval_date",
            "crypto_history",
            "BTC",
            "PRICE_ALERT",
        ):
            assert excluded not in encoded
    target = tmp_path / "target.db"
    setup_database(target)
    with closing(sqlite3.connect(target)) as dest:
        dest.execute("PRAGMA foreign_keys=ON")
        restore_snapshot(dest, json.loads(encoded))
        assert dest.execute("SELECT ledger_item_id,shares FROM transactions").fetchone() == (
            1,
            "10.01",
        )
        assert dest.execute("SELECT asset_id FROM scheduled_tasks").fetchone() == (3,)
        assert dest.execute("SELECT linked_item_id FROM goals").fetchone() == (1,)
        assert json.loads(dest.execute("SELECT tracking FROM goals WHERE id=2").fetchone()[0])[
            "links"
        ] == ["a1", "i2:8"]
        assert (
            json.loads(dest.execute("SELECT data FROM constellation_maps").fetchone()[0])["nodes"][
                0
            ]["goalId"]
            == 1
        )
        config = json.loads(dest.execute("SELECT config FROM user_settings").fetchone()[0])
        assert set(config["dashboard"]) == {"a1", "i2", "tx1", "tx2"}
        attrs = [
            json.loads(r[0]) for r in dest.execute("SELECT attributes FROM holdings ORDER BY id")
        ]
        assert "account_id" not in attrs[0]
        assert dest.execute("SELECT account_id FROM holdings WHERE id=1").fetchone() == (1,)
        assert attrs[2]["lumen_events"] == [
            {
                "key": "m1",
                "cashTx": 2,
                "funding": 1,
                "type": "Payment",
                "date": "2025-07-02",
                "amount": 1,
            }
        ]

        def keyed(snapshot):
            return {e["id"]: e for e in snapshot["records"]}

        assert keyed(export_snapshot(dest)) == keyed(payload)
        with pytest.raises(ValueError, match="empty"):
            restore_snapshot(dest, payload)


def test_invalid_portable_reference_rolls_back_restore(source_path, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    with closing(sqlite3.connect(source_path)) as source:
        payload = export_snapshot(source)
    payload["records"] = [r for r in payload["records"] if r["entity"] != "goals"]
    target = tmp_path / "fresh.db"
    setup_database(target)
    with closing(sqlite3.connect(target)) as db:
        with pytest.raises((KeyError, ValueError)):
            restore_snapshot(db, payload)
        assert db.execute("SELECT count(*) FROM users").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM lumen_records").fetchone() == (0,)


def test_older_snapshot_rekeys_single_balance_and_goal():
    from app.services.portable import upgrade_v1

    snapshot = {
        "version": 1,
        "records": [
            {
                "id": "a",
                "entity": "ledger_items",
                "revision": 1,
                "data": {"attributes": {}, "name": "Cash", "created_at": None, "updated_at": None},
            },
            {"id": "b", "entity": "goals", "revision": 3, "data": {"title": "Goal"}},
            {
                "id": "c",
                "entity": "goal_tracking",
                "revision": 2,
                "data": {"goal_id": "b", "data": {"links": ["ia"]}, "revision": 7},
            },
            {
                "id": "d",
                "entity": "user_settings",
                "revision": 2,
                "data": {"config": {"dashboard": {"ia": {"bank": "Bank", "type": "Savings"}}}},
            },
        ],
    }
    item, goal, old, settings, account = upgrade_v1(snapshot)["records"]
    assert item["entity"] == "holdings" and item["data"]["account_id"] == account["id"]
    assert account["data"]["bank"] == "Bank" and account["data"]["account_type"] == "Savings"
    assert settings["data"]["config"]["dashboard"] == {"ia": {}}
    assert goal["data"]["tracking"] == {"links": ["ia"]} and goal["data"]["revision"] == 7
    assert old == {"id": "c", "entity": "goal_tracking", "revision": 3}
    assert snapshot["records"][0]["entity"] == "ledger_items"


def test_tasks_upgrade_preserves_rows_and_translates_transfer_links(source_path, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    with closing(sqlite3.connect(source_path)) as db, db:
        db.execute("ALTER TABLE scheduled_tasks DROP COLUMN details")
        db.execute("PRAGMA user_version=0")
        db.execute("""INSERT INTO scheduled_tasks(id,user_id,title,recurrence,next_due,asset_id)
                        VALUES(9,1,'Existing','MONTHLY','2026-07-31',3)""")
    setup_database(source_path)
    setup_database(source_path)
    with closing(sqlite3.connect(source_path)) as db:
        row = db.execute("SELECT title,details,asset_id FROM scheduled_tasks").fetchone()
        assert row == ("Existing", None, 3)
        with db:
            db.execute(
                "UPDATE scheduled_tasks SET details=?",
                (json.dumps({"account": "a7", "other": "i12"}),),
            )
        snapshot = export_snapshot(db)
    target = tmp_path / "restore.db"
    setup_database(target)
    with closing(sqlite3.connect(target)) as db:
        restore_snapshot(db, snapshot)
        (details,) = db.execute("SELECT details FROM scheduled_tasks").fetchone()
        assert json.loads(details) == {"account": "a1", "other": "i2"}


@pytest.mark.parametrize(
    ("legacy", "expected"),
    [
        ("IRA", "Retirement"),
        ("Traditional IRA", "Retirement"),
        ("Roth IRA", "Retirement"),
        ("401(k)", "Retirement"),
        ("Roth 401(k)", "Retirement"),
        ("529 Plan", "Education"),
    ],
)
def test_portfolio_type_upgrade_preserves_history(source_path, legacy, expected):
    def history(db):
        return [
            db.execute(f"SELECT * FROM {table} ORDER BY id").fetchall()
            for table in ("holdings", "transactions", "goals")
        ]

    with closing(sqlite3.connect(source_path)) as db, db:
        db.execute("PRAGMA user_version=0")
        db.execute("UPDATE accounts SET account_type=? WHERE id=7", (legacy,))
        before = history(db)
        timestamp = db.execute("SELECT updated_at FROM accounts WHERE id=7").fetchone()[0]
    setup_database(source_path)
    with closing(sqlite3.connect(source_path)) as db:
        assert db.execute(
            "SELECT name,portfolio,account_type,updated_at FROM accounts WHERE id=7"
        ).fetchone() == ("Archive", 1, expected, timestamp)
        assert history(db) == before
        revisions = db.execute("SELECT * FROM lumen_records ORDER BY record_id").fetchall()
    setup_database(source_path)
    with closing(sqlite3.connect(source_path)) as db:
        assert revisions == db.execute("SELECT * FROM lumen_records ORDER BY record_id").fetchall()


def test_fx_round_trip_and_legacy_classification(source_path, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    with closing(sqlite3.connect(source_path)) as db, db:
        db.execute("PRAGMA user_version=0")
        db.execute("UPDATE accounts SET name='ROTH IRA',account_type=NULL WHERE id=7")
        db.execute("INSERT INTO exchange_rate_history VALUES ('INR','2026-01-01',90)")
    setup_database(source_path)
    with closing(sqlite3.connect(source_path)) as db:
        assert db.execute("SELECT account_type FROM accounts ORDER BY id").fetchall() == [
            ("Retirement",),
            ("Savings",),
        ]
        snap = export_snapshot(db)
    target = tmp_path / "restored.db"
    setup_database(target)
    with closing(sqlite3.connect(target)) as db:
        restore_snapshot(db, snap)
        assert export_snapshot(db)["fx"] == [["INR", "2026-01-01", 90]]


def test_income_schedule_restore_preserves_destination_and_identity(source_path, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    details = dict(
        account="i12",
        incomeId="stable-id",
        type="Paycheck",
        repeat="Biweekly",
        anchor=12,
        paused=False,
        variable=False,
        auto=True,
        last="2026-06-28",
    )
    with closing(sqlite3.connect(source_path)) as db:
        with db:
            db.execute(
                """INSERT INTO scheduled_tasks
                (user_id,title,recurrence,next_due,asset_id,amount,details)
                VALUES (1,'Work','ONE_TIME','2026-07-12',12,200,?)""",
                (json.dumps(details),),
            )
        payload = export_snapshot(db)
    target = tmp_path / "income.db"
    setup_database(target)
    with closing(sqlite3.connect(target)) as db:
        restore_snapshot(db, payload)
        asset, data = db.execute("SELECT asset_id,details FROM scheduled_tasks").fetchone()
        assert asset == 2
        assert json.loads(data) == {**details, "account": "i2"}


@pytest.mark.parametrize("complete", [False, True])
def test_planner_backup_round_trip(source_path, tmp_path, complete):
    from app.services import archive

    budget = dict(
        currency="INR",
        track=True,
        rows=[],
        income=[dict(id="i", name="Studio", orbit="schedule-key", plan=2300, received=0)],
    )
    plan = dict(
        revision=3, months={"2026-12": budget}, templates=[dict(id="a", name="Plan", budget=budget)]
    )
    output = tmp_path / "plan.lumen"
    target = tmp_path / "restored.db"
    with closing(sqlite3.connect(source_path)) as db:
        db.execute(
            "UPDATE user_settings SET config=json_set(config,'$.dashboard.northStar',json(?))",
            (json.dumps(plan),),
        )
        db.commit()
        archive.write(db, output, complete, {}, lambda *_: None)
    archive.stage(output, target, lambda *_: None, lambda: False)
    with closing(sqlite3.connect(target)) as db:
        config = json.loads(db.execute("SELECT config FROM user_settings").fetchone()[0])
        assert config["dashboard"]["northStar"] == plan
