import json
import sqlite3
from contextlib import closing

import pytest
from sqlalchemy import create_engine

from app import cleanup
from app.storage import initialize


@pytest.fixture
def legacy(tmp_path):
    path = tmp_path / "networth-dev.db"
    engine = create_engine(f"sqlite:///{path}")
    initialize(engine)
    engine.dispose()
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript("""
        CREATE TABLE chat_sessions (id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id));
        CREATE TABLE chat_messages (id INTEGER PRIMARY KEY,session_id INTEGER
            REFERENCES chat_sessions(id),content TEXT);
        INSERT INTO chat_sessions VALUES (1,1);
        INSERT INTO chat_messages VALUES(1,1,'private message');
        CREATE VIEW old_messages AS SELECT * FROM chat_messages;
        CREATE INDEX message_idx ON chat_messages(session_id);
        CREATE TRIGGER obsolete AFTER UPDATE ON accounts BEGIN DELETE FROM chat_messages; END;
        ALTER TABLE accounts ADD COLUMN obsolete_name TEXT;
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
        INSERT INTO alerts(user_id,type,title,message)
          VALUES(1,'AI_OBSERVATION','Old','Message'),(1,'PRICE_ALERT','Keep','Message');
        INSERT INTO crypto_history(ticker,date,close_price) VALUES('BTC','2025-01-01',12);
        INSERT INTO accounts(id,name) VALUES (8,'Removed');
        DELETE FROM accounts WHERE id=8;
        """)
        config = {
            "legacy": True,
            "last_market_eval_date": "2025-04-04",
            "allowDuplicates": False,
            "dashboard": {
                "a7": {"closed": "2025-02-01"},
                "tx8": {"note": "Travel"},
                "preferences": {"bubbles": True},
                "tx99": {},
            },
        }
        db.execute(
            "INSERT INTO user_settings(id,user_id,config) VALUES (1,1,?)", (json.dumps(config),)
        )
    return path


def read(path, sql):
    with closing(sqlite3.connect(path)) as db:
        return db.execute(sql).fetchall()


def test_preview_backup_preservation_and_repeat(legacy, capsys):
    before = legacy.read_bytes()
    assert cleanup.cleanup(legacy, show_audit=True) is None
    assert legacy.read_bytes() == before
    preview = capsys.readouterr().out
    assert "a7 'Archive': 1 items" in preview and "transactions 1 0" in preview
    assert "chat_messages (1 rows)" in preview and "private message" not in preview
    saved = cleanup.cleanup(legacy, apply=True)
    assert read(saved, "SELECT content FROM chat_messages") == [("private message",)]
    assert (
        read(
            legacy,
            "SELECT name FROM sqlite_schema "
            "WHERE name LIKE 'chat_%' OR name LIKE 'old_%' OR name='obsolete'",
        )
        == []
    )
    assert "obsolete_name" not in [row[1] for row in read(legacy, "PRAGMA table_info(accounts)")]
    for table in (
        "transactions",
        "ledger_items",
        "goals",
        "goal_tracking",
        "constellation_maps",
        "crypto_history",
        "lumen_migrations",
    ):
        sql = f"SELECT * FROM {table}"
        assert read(legacy, sql) == read(saved, sql)
    assert read(legacy, "SELECT type FROM alerts") == [("PRICE_ALERT",)]
    config = json.loads(read(legacy, "SELECT config FROM user_settings")[0][0])
    assert config == {
        "last_market_eval_date": "2025-04-04",
        "allowDuplicates": False,
        "dashboard": {"a7": {"closed": "2025-02-01"}, "tx8": {"note": "Travel"}},
    }
    sql = "SELECT * FROM lumen_records WHERE entity!='user_settings' ORDER BY record_id"
    assert read(legacy, sql) == read(saved, sql)
    assert read(legacy, "SELECT revision FROM lumen_records WHERE entity='user_settings'") == [(2,)]
    assert cleanup.cleanup(legacy, apply=True) is None
    assert len(list(saved.parent.glob("before-cleanup*"))) == 1


def test_failure_rolls_back_ddl_and_content(legacy, monkeypatch):
    def reject(db):
        assert not db.execute(
            "SELECT 1 FROM main.sqlite_schema WHERE name='chat_messages'"
        ).fetchone()
        raise ValueError("simulated failure")

    monkeypatch.setattr(cleanup, "verify_tracking", reject)
    with pytest.raises(ValueError, match="simulated"):
        cleanup.cleanup(legacy, apply=True)
    assert read(legacy, "SELECT content FROM chat_messages") == [("private message",)]
    assert len(read(legacy, "SELECT id FROM alerts")) == 2


def test_missing_or_unrecognized_database_is_not_rebuilt(tmp_path):
    path = tmp_path / "other.db"
    with pytest.raises(FileNotFoundError):
        cleanup.cleanup(path, apply=True)
    assert not path.exists()
    read(path, "CREATE TABLE notes(id INTEGER)")
    with pytest.raises(ValueError, match="Missing"):
        cleanup.cleanup(path, apply=True)
    assert read(path, "SELECT name FROM sqlite_schema") == [("notes",)]


def test_portable_snapshot_maps_nested_links_and_preserves_revisions(legacy, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    cleanup.cleanup(legacy, apply=True)
    with closing(sqlite3.connect(legacy)) as source:
        source.executescript("""
            UPDATE users SET hashed_password='excluded secret';
            INSERT INTO ledger_items(id,user_id,name,category,value,current_price,
            is_liability,attributes)
                VALUES (22,1,'Card','CREDIT_CARD',0,1,1,
                '{"lumen_events":[{"key":"m1","cashTx":8,"funding":3}]}');
            INSERT INTO scheduled_tasks(id,user_id,title,recurrence,next_due,asset_id)
                VALUES (55,1,'Task','ONE_TIME','2027-01-01',22);
            UPDATE goal_tracking SET data='{"links":["a7","i3:8"]}';
            INSERT INTO accounts(id,user_id,name) VALUES (8,1,'New account');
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
        assert dest.execute("SELECT asset_id FROM scheduled_tasks").fetchone() == (2,)
        assert dest.execute("SELECT linked_item_id FROM goals").fetchone() == (1,)
        assert json.loads(dest.execute("SELECT data FROM goal_tracking").fetchone()[0])[
            "links"
        ] == ["a1", "i1:8"]
        assert (
            json.loads(dest.execute("SELECT data FROM constellation_maps").fetchone()[0])["nodes"][
                0
            ]["goalId"]
            == 1
        )
        config = json.loads(dest.execute("SELECT config FROM user_settings").fetchone()[0])
        assert set(config["dashboard"]) == {"a1", "tx1"}
        attrs = [
            json.loads(r[0])
            for r in dest.execute("SELECT attributes FROM ledger_items ORDER BY id")
        ]
        assert attrs[0]["account_id"] == 1
        assert attrs[1]["lumen_events"] == [{"key": "m1", "cashTx": 1, "funding": 1}]

        def keyed(snapshot):
            return {e["id"]: e for e in snapshot["records"]}

        assert keyed(export_snapshot(dest)) == keyed(payload)
        with pytest.raises(ValueError, match="empty"):
            restore_snapshot(dest, payload)


def test_invalid_portable_reference_rolls_back_restore(legacy, tmp_path):
    from app.services.portable import export_snapshot, restore_snapshot

    cleanup.cleanup(legacy, apply=True)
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


def test_cleanup_preserves_upgraded_quote_index(legacy):
    with closing(sqlite3.connect(legacy)) as db, db:
        db.executescript("""
            DROP TABLE equity_history;
            CREATE TABLE equity_history (
                id INTEGER PRIMARY KEY, ticker TEXT, date DATETIME, close_price FLOAT,
                interval TEXT, provider TEXT, adjustment TEXT, currency TEXT, trading_date DATE
            );
            CREATE UNIQUE INDEX uq_equity_history_quote ON equity_history
                (ticker, date, interval, provider, adjustment, currency);
            CREATE INDEX ix_equity_history_ticker ON equity_history(ticker);
            CREATE INDEX ix_equity_history_id ON equity_history(id);
            INSERT INTO equity_history VALUES
                (1,'TEST','2026-01-01',10,'1d','local','raw','USD',NULL);
        """)
    cleanup.cleanup(legacy, apply=True)
    indexes = {row[1] for row in read(legacy, "PRAGMA index_list(equity_history)")}
    assert "uq_equity_history_quote" in indexes
    assert indexes.isdisjoint({"ix_equity_history_id", "ix_equity_history_ticker"})
    with closing(sqlite3.connect(legacy)) as db, db:
        db.execute("""
            INSERT INTO equity_history VALUES
                (2,'TEST','2026-01-01',11,'1d','local','raw','USD',NULL)
            ON CONFLICT(ticker,date,interval,provider,adjustment,currency)
            DO UPDATE SET close_price=excluded.close_price
        """)
    assert read(legacy, "SELECT id,close_price FROM equity_history") == [(1, 11)]


@pytest.mark.parametrize("apply", [False, True])
def test_broken_retained_links_reported_before_backup(legacy, apply, capsys):
    read_sql = "SELECT id,linked_item_id FROM goals"
    with closing(sqlite3.connect(legacy)) as db, db:
        db.execute("PRAGMA foreign_keys=OFF")
        db.execute("UPDATE goals SET linked_item_id=999")
        db.execute("UPDATE chat_messages SET session_id=999")
        db.execute("UPDATE alerts SET user_id=999 WHERE type='AI_OBSERVATION'")
    with pytest.raises(ValueError, match="1 broken reference"):
        cleanup.cleanup(legacy, apply=apply)
    assert "goals rowid=4 linked_item_id -> ledger_items.id" in capsys.readouterr().out
    assert read(legacy, read_sql) == [(4, 999)]
    assert not (legacy.parent / ".lumen-backups").exists()


@pytest.mark.parametrize("valid", [True, False])
def test_legacy_alert_constraint(legacy, valid, capsys):
    with closing(sqlite3.connect(legacy)) as db, db:
        db.execute("PRAGMA foreign_keys=OFF")
        sql = db.execute("SELECT sql FROM sqlite_schema WHERE name='alerts'").fetchone()[0]
        db.execute("DROP TABLE alerts")
        db.execute(sql.rstrip()[:-1] + ", FOREIGN KEY(asset_id) REFERENCES ledger_items(id))")
        db.execute("""INSERT INTO alerts(id,user_id,type,title,message,asset_id)
                      VALUES (32,1,'GOAL_MILESTONE','Goal','Keep',4),
                             (33,1,'BALANCE_CHANGE','Balance','Keep',3)""")
        if not valid:
            db.execute("UPDATE alerts SET asset_id=999 WHERE id=33")
    if not valid:
        with pytest.raises(ValueError, match="broken reference"):
            cleanup.cleanup(legacy, apply=True)
        assert "alerts rowid=33" in capsys.readouterr().out
        return
    before = legacy.read_bytes()
    cleanup.cleanup(legacy)
    assert "Rebuild alerts" in capsys.readouterr().out
    assert legacy.read_bytes() == before
    backup = cleanup.cleanup(legacy, apply=True)
    assert read(legacy, "SELECT * FROM alerts") == read(backup, "SELECT * FROM alerts")
    assert read(legacy, "PRAGMA foreign_key_check") == []
    assert [r[2] for r in read(legacy, "PRAGMA foreign_key_list(alerts)")] == ["users"]
    assert cleanup.cleanup(legacy, apply=True) is None
