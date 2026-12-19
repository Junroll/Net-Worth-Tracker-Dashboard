from sqlalchemy import create_engine

from app.services.change_tracking import install_change_tracking
from app.storage import Base


def test_identity_backfill_rollback_tombstones_and_price_exclusion():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with engine.begin() as con:
        con.exec_driver_sql("INSERT INTO user_settings(id,config) VALUES(1,'{}')")
    install_change_tracking(engine)
    install_change_tracking(engine)
    with engine.connect() as con:
        query = "SELECT record_id, revision, deleted FROM lumen_records ORDER BY rowid"
        uid, rev, deleted = con.exec_driver_sql(query).one()
        assert rev == 1 and not deleted
        con.exec_driver_sql("DELETE FROM user_settings")
        con.rollback()
        assert con.exec_driver_sql(query).one() == (uid, 1, 0)
        con.exec_driver_sql("UPDATE user_settings SET config='{}'")
        con.exec_driver_sql("DELETE FROM user_settings")
        con.exec_driver_sql("INSERT INTO user_settings(id,config) VALUES(1,'{}')")
        con.exec_driver_sql(
            "INSERT INTO equity_history(ticker,date,close_price) VALUES('ABC','2026-03-01',40)"
        )
        old, new = con.exec_driver_sql(query).all()
        assert old == (uid, 3, 1)
        assert new[0] != uid and new[1:] == (1, 0)


def test_upgrade_tracks_manual_valuations_but_not_market_repricing():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with engine.begin() as db:
        db.exec_driver_sql("""INSERT INTO ledger_items(id,category,value,current_price,is_liability)
            VALUES (1,'VEHICLE',200,1,0),(2,'EQUITY',50,25,0)""")
        db.exec_driver_sql("""CREATE TRIGGER lumen_ledger_items_update
            AFTER UPDATE OF name ON ledger_items
            BEGIN SELECT 1; END""")
    install_change_tracking(engine)
    install_change_tracking(engine)
    with engine.begin() as db:
        db.exec_driver_sql("UPDATE ledger_items SET value=value+10,current_price=30")
        assert db.exec_driver_sql(
            "SELECT local_id,revision FROM lumen_records ORDER BY local_id"
        ).all() == [(1, 2), (2, 1)]
