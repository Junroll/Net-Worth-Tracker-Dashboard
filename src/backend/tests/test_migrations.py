import sqlite3

import pytest

from app.services.migrations import migrate_transactions


def legacy(path):
    with sqlite3.connect(path) as db:
        db.executescript("""
            CREATE TABLE ledger_items (id INTEGER PRIMARY KEY, attributes JSON);
            INSERT INTO ledger_items VALUES (1,'{"date_purchased":"2025-04-01T00:00:00Z"}');
            CREATE TABLE transactions (id INTEGER PRIMARY KEY,ledger_item_id INTEGER,
              trade_type TEXT, shares FLOAT,price FLOAT,date DATETIME,created_at DATETIME,updated_at DATETIME);
            CREATE INDEX ix_transactions_date ON transactions(date);
            INSERT INTO transactions VALUES (1,1,'BUY',0.1,120,'2025-04-01 00:00:00','2025-04-01 20:00:00',NULL);
            INSERT INTO transactions VALUES (2,1,'BUY',0.2,130,'2025-04-01 12:00:00.000000',NULL,NULL);
        """)


def test_upgrade_once_with_backup(tmp_path):
    path = tmp_path / "networth-dev.db"
    legacy(path)
    backup = migrate_transactions(path)
    with sqlite3.connect(backup) as db:
        assert (
            db.execute("SELECT date FROM transactions WHERE id=1").fetchone()[0]
            == "2025-04-01 00:00:00"
        )
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT date,shares FROM transactions ORDER BY id").fetchall() == [
            ("2025-04-01", "0.1"),
            ("2025-04-01", "0.2"),
        ]
        assert (
            db.execute("SELECT created_at FROM transactions WHERE id=1").fetchone()[0]
            == "2025-04-01 20:00:00"
        )
        assert (
            db.execute(
                "SELECT json_extract(attributes,'$.date_purchased') FROM ledger_items"
            ).fetchone()[0]
            == "2025-04-01"
        )
        assert "ix_transactions_date" in {
            r[1] for r in db.execute("pragma index_list(transactions)")
        }
    assert migrate_transactions(path) is None


def test_invalid_date_rolls_back_entire_migration(tmp_path):
    path = tmp_path / "networth-dev.db"
    legacy(path)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE ledger_items SET attributes=?", ('{"date_purchased":"invalid"}',))
    with pytest.raises(ValueError):
        migrate_transactions(path)
    with sqlite3.connect(path) as db:
        assert "link_id" not in {r[1] for r in db.execute("pragma table_info(transactions)")}
        assert db.execute("SELECT count(*) FROM transactions").fetchone() == (2,)
