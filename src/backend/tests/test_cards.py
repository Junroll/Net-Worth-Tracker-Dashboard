import json
import os
import sqlite3
from contextlib import closing

import pytest

from app.services import card_statements as cards


def fixture_db(path):
    with closing(sqlite3.connect(path)) as db, db:
        db.execute(
            "CREATE TABLE ledger_items(id INTEGER PRIMARY KEY,user_id,category,"
            "is_liability,attributes,value)"
        )
        for i in range(1, 5):
            events = []
            for j, (kind, amount) in enumerate(
                [
                    ("Charge", 110),
                    ("Payment", 50),
                    ("Payment", 60),
                    ("Charge", 50),
                    ("Charge", 70),
                    ("Payment", 70),
                ]
            ):
                events.append(
                    dict(
                        key=f"{i}-{j}",
                        date=f"2026-01-0{j + 1}",
                        amount=amount,
                        type=kind,
                        note="Keep",
                    )
                )
            attrs = json.dumps(dict(lumen_opening=0, lumen_events=events))
            db.execute(
                "INSERT INTO ledger_items VALUES(?,1,?,1,?,50)",
                (i, "CREDIT_CARD" if i < 4 else "CUSTOM_LIABILITY", attrs),
            )


def rows(path):
    with closing(sqlite3.connect(path)) as db:
        return [
            json.loads(r[0])["lumen_events"]
            for r in db.execute("SELECT attributes FROM ledger_items ORDER BY id")
        ]


def test_migration(tmp_path):
    path = tmp_path / "dev.db"
    fixture_db(path)
    old = rows(path)
    cards.migrate_cards(path)
    (backup,) = list(tmp_path.glob(".lumen-backups/*.db"))
    assert rows(backup) == old
    current = rows(path)
    for events in current[:3]:
        assert events[0]["type"] == "Statement"
        assert events[1]["statement"] == events[2]["statement"] == events[0]["key"]
        assert "statement" not in events[-1]
    assert current[3] == old[3]
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("UPDATE ledger_items SET category='CREDIT_CARD' WHERE id=4")
    cards.migrate_cards(path)
    assert rows(path) == current and backup.exists()
    os.utime(backup, (1, 1))
    cards.migrate_cards(path)
    assert not backup.exists()


def test_failed_verification(tmp_path, monkeypatch):
    path = tmp_path / "dev.db"
    fixture_db(path)
    old = rows(path)
    convert = cards.convert

    def corrupt(events, opening):
        convert(events, opening)
        if events[0]["key"] == "2-0":
            events[0]["amount"] = 500

    monkeypatch.setattr(cards, "convert", corrupt)
    with pytest.raises(RuntimeError):
        cards.migrate_cards(path)
    assert rows(path) == old
    assert rows(next(tmp_path.glob(".lumen-backups/*.db"))) == old
