import json
import sqlite3
from contextlib import closing

import pytest
from sqlalchemy import create_engine

from app.services import normalize
from app.storage import Base, initialize


def upgrade(path):
    engine = create_engine(f"sqlite:///{path}")
    try:
        initialize(engine)
    finally:
        engine.dispose()


@pytest.fixture
def legacy(tmp_path):
    path = tmp_path / "alpha4.db"
    engine = create_engine(f"sqlite:///{path}")
    Base.metadata.create_all(engine)
    engine.dispose()
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript("""
        ALTER TABLE accounts DROP COLUMN portfolio;
        ALTER TABLE accounts DROP COLUMN bank;
        ALTER TABLE accounts DROP COLUMN account_type;
        ALTER TABLE goals DROP COLUMN tracking;
        ALTER TABLE goals DROP COLUMN revision;
        ALTER TABLE holdings RENAME TO ledger_items;
        DROP TABLE ledger_items;
        CREATE TABLE ledger_items(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id),
            name TEXT,category TEXT,value FLOAT,current_price FLOAT,is_liability INTEGER,
            attributes JSON,created_at DATETIME,updated_at DATETIME);
        CREATE TABLE goal_tracking(goal_id INTEGER PRIMARY KEY REFERENCES goals(id),
            data JSON,revision INTEGER);
        CREATE TABLE lumen_records(record_id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
            entity TEXT,local_id INTEGER,revision INTEGER DEFAULT 1,deleted INTEGER DEFAULT 0,
            acknowledged_revision INTEGER DEFAULT 0);
        INSERT INTO lumen_records(entity,local_id,revision) VALUES
            ('goal_tracking',4,5), ('ledger_items',3,9), ('goals',4,10);
        INSERT INTO users(id) VALUES(1);
        INSERT INTO accounts(id,user_id,name) VALUES(7,1,'Archive');
        INSERT INTO ledger_items(id,user_id,name,category,value,current_price,
            is_liability,attributes)
          VALUES (3,1,'Cash','CASH_CHECKING',10.01,1,0,'{"account_id":7}');
        INSERT INTO transactions(id,ledger_item_id,trade_type,shares,price,date)
          VALUES (8,3,'DEPOSIT','10.01','1','2025-07-01');
        INSERT INTO goals(id,user_id,title,goal_type,term_length,target_amount,
            target_date,linked_item_id)
          VALUES (4,1,'Save','TARGET_BALANCE','LONG_TERM',100,'2027-01-01',3);
        INSERT INTO goal_tracking VALUES(4,'{"links":["a7"]}',2);
        INSERT INTO constellation_maps VALUES(1,3,'{"nodes":[{"goalId":4}]}');
        INSERT INTO ledger_items(id,user_id,name,category,value,current_price,
            is_liability,attributes)
          VALUES(12,1,'Bank','CASH_SAVINGS',30,1,0,'{"apy":2}');
        INSERT INTO user_settings(id,user_id,config) VALUES
          (1,1,'{"dashboard":{"a7":{"type":"Brokerage"},
            "i12":{"bank":"Institution","type":"Savings"},"tx8":{"note":"Travel"}}}');
        INSERT INTO crypto_history(ticker,date,close_price) VALUES('BTC','2025-01-01',12);
        """)
    return path


def read(path, sql):
    with closing(sqlite3.connect(path)) as db:
        return db.execute(sql).fetchall()


def test_upgrade_and_restart(legacy):
    ids = read(legacy, "SELECT record_id FROM lumen_records ORDER BY rowid")
    upgrade(legacy)
    upgrade(legacy)
    backups = list((legacy.parent / ".lumen-backups").glob("before-alpha5-*.db"))
    assert len(backups) == 1
    assert read(backups[0], "SELECT goal_id FROM goal_tracking") == [(4,)]
    assert read(legacy, "SELECT portfolio,bank,account_type FROM accounts ORDER BY id") == [
        (1, None, "Brokerage"),
        (0, "Institution", "Savings"),
    ]
    assert read(legacy, "SELECT id,account_id FROM holdings ORDER BY id") == [(3, 7), (12, 8)]
    assert read(legacy, "SELECT revision FROM goals") == [(2,)]
    assert read(legacy, "SELECT record_id FROM lumen_records ORDER BY rowid LIMIT 3") == ids
    assert read(
        legacy, "SELECT entity,revision,deleted FROM lumen_records ORDER BY rowid LIMIT 3"
    ) == [("goal_tracking", 6, 1), ("holdings", 9, 0), ("goals", 10, 0)]
    assert read(legacy, "PRAGMA foreign_key_check") == []
    assert read(legacy, "PRAGMA foreign_key_list(transactions)")[0][2] == "holdings"
    with closing(sqlite3.connect(legacy)) as db:
        db.execute("PRAGMA foreign_keys=ON")
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("UPDATE holdings SET account_id=999")


def test_invalid_upgrade_rolls_back(legacy, monkeypatch):
    verify = normalize.verify

    def corrupt(db):
        db.execute("UPDATE transactions SET price='11'")
        verify(db)

    monkeypatch.setattr(normalize, "verify", corrupt)
    with pytest.raises(RuntimeError, match="verification failed"):
        upgrade(legacy)
    assert read(legacy, "SELECT price FROM transactions") == [("1",)]
    assert read(legacy, "SELECT goal_id FROM goal_tracking") == [(4,)]
    assert read(legacy, "SELECT count(*) FROM ledger_items") == [(2,)]
    assert not read(legacy, "PRAGMA table_info(holdings)")


def test_portable_snapshot_maps_nested_links_and_preserves_revisions(legacy, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    upgrade(legacy)
    with closing(sqlite3.connect(legacy)) as source:
        source.executescript("""
            UPDATE users SET hashed_password='excluded secret';
            INSERT INTO accounts(id,user_id,name,portfolio) VALUES(9,1,'Card',0);
            INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
            is_liability,attributes)
                VALUES (22,9,1,'Card','CREDIT_CARD',0,1,1,
                '{"lumen_events":[{"key":"m1","cashTx":8,"funding":3}]}');
            INSERT INTO scheduled_tasks(id,user_id,title,recurrence,next_due,asset_id)
                VALUES (55,1,'Task','ONE_TIME','2027-01-01',22);
            UPDATE goals SET tracking='{"links":["a7","i3:8"]}';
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
    engine = create_engine(f"sqlite:///{target}")
    initialize(engine)
    engine.dispose()
    with closing(sqlite3.connect(target)) as dest:
        dest.execute("PRAGMA foreign_keys=ON")
        restore_snapshot(dest, json.loads(encoded))
        assert dest.execute("SELECT ledger_item_id,shares FROM transactions").fetchone() == (
            1,
            "10.01",
        )
        assert dest.execute("SELECT asset_id FROM scheduled_tasks").fetchone() == (3,)
        assert dest.execute("SELECT linked_item_id FROM goals").fetchone() == (1,)
        assert json.loads(
            dest.execute("SELECT tracking FROM goals WHERE tracking IS NOT NULL").fetchone()[0]
        )["links"] == ["a1", "i1:8"]
        assert (
            json.loads(dest.execute("SELECT data FROM constellation_maps").fetchone()[0])["nodes"][
                0
            ]["goalId"]
            == 1
        )
        config = json.loads(dest.execute("SELECT config FROM user_settings").fetchone()[0])
        assert set(config["dashboard"]) == {"a1", "i2", "tx1"}
        attrs = [
            json.loads(r[0]) for r in dest.execute("SELECT attributes FROM holdings ORDER BY id")
        ]
        assert "account_id" not in attrs[0]
        assert dest.execute("SELECT account_id FROM holdings WHERE id=1").fetchone() == (1,)
        assert attrs[2]["lumen_events"] == [{"key": "m1", "cashTx": 1, "funding": 1}]

        def keyed(snapshot):
            return {e["id"]: e for e in snapshot["records"]}

        assert keyed(export_snapshot(dest)) == keyed(payload)
        with pytest.raises(ValueError, match="empty"):
            restore_snapshot(dest, payload)


def test_invalid_portable_reference_rolls_back_restore(legacy, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    upgrade(legacy)
    with closing(sqlite3.connect(legacy)) as source:
        payload = export_snapshot(source)
    payload["records"] = [r for r in payload["records"] if r["entity"] != "goals"]
    target = tmp_path / "fresh.db"
    engine = create_engine(f"sqlite:///{target}")
    initialize(engine)
    engine.dispose()
    with closing(sqlite3.connect(target)) as db:
        with pytest.raises((KeyError, ValueError)):
            restore_snapshot(db, payload)
        assert db.execute("SELECT count(*) FROM users").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM lumen_records").fetchone() == (0,)


def test_legacy_milestone_survives_without_cleanup(legacy):
    with closing(sqlite3.connect(legacy)) as db, db:
        sql = db.execute("SELECT sql FROM sqlite_schema WHERE name='alerts'").fetchone()[0]
        db.execute("DROP TABLE alerts")
        db.execute(sql.rstrip()[:-1] + ", FOREIGN KEY(asset_id) REFERENCES ledger_items(id))")
        db.execute("""INSERT INTO alerts(id,user_id,type,title,message,asset_id)
                      VALUES (32,1,'GOAL_MILESTONE','Goal','Keep',4)""")
    upgrade(legacy)
    assert read(legacy, "SELECT asset_id FROM alerts") == [(4,)]
    assert read(legacy, "PRAGMA foreign_key_check") == []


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
