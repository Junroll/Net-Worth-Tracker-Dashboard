from sqlalchemy import create_engine
from app.main import Base
from app.services.change_tracking import install_change_tracking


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
