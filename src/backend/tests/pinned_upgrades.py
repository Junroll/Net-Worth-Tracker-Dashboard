"""Full-history integration drill. Run with uv run --locked python tests/pinned_upgrades.py."""

import io
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
WRITERS = {
    "alpha": "1ead180157d085c00ee09124309a6bb363009413",
    "v1": "13cc6c711918659707abc12da4ab760fa870ea54",
    "v2": "0ea6a037b1375b676d4516518a6baf7d9b6017b4",
    "prior": "de44c7aa109fe24190edf5535c58dd1fa2855df3",
}
GUARD = """
import os, sys, sqlite3, json, base64
from pathlib import Path
from contextlib import closing
def offline(event,args):
    if event in ('socket.connect','subprocess.Popen'):
        raise RuntimeError("external job in migration test")
sys.addaudithook(offline)
assert Path.cwd() == Path.home()
from app.database import Base, engine
from app.storage import initialize
from app.services import portable, change_tracking
"""
WRITE = """
alpha=sys.argv[1]=='alpha'
if alpha:
    Base.metadata.create_all(engine)
    change_tracking.install_change_tracking(engine)
else:
    initialize(engine)
with engine.begin() as conn:
    q=conn.exec_driver_sql
    q("INSERT INTO users(id) VALUES(1)")
    if alpha:
        q('''INSERT INTO ledger_items(id,user_id,name,category,value,current_price,
           is_liability,attributes) VALUES(7,1,'Cash','CASH_CHECKING',83,1,0,'{}')''')
        q('''INSERT INTO goals(id,user_id,title,goal_type,term_length,target_amount,
          target_date,linked_item_id)
          VALUES(8,1,'Goal','TARGET_BALANCE','LONG_TERM',99,'2028-01-01',7)''')
        q("INSERT INTO goal_tracking VALUES(8,?,4)",(json.dumps(dict(kind="links",links=["i7"])),))
    else:
        q('''INSERT INTO accounts(id,user_id,name,portfolio,account_type)
          VALUES(12,1,'Cash',0,'Checking')''')
        q('''INSERT INTO holdings(id,account_id,user_id,name,category,value,current_price,
          is_liability,attributes) VALUES(7,12,1,'Cash','CASH_CHECKING',83,1,0,'{}')''')
    q('''INSERT INTO transactions(id,ledger_item_id,trade_type,shares,price,date)
      VALUES(41,7,'DEPOSIT','93','1','2025-01-01'),(55,7,'WITHDRAW','10','1','2025-01-01')''')
    q("UPDATE lumen_records SET acknowledged_revision=1")
    rows=[list(r) for r in q("SELECT * FROM lumen_records ORDER BY record_id")]
    Path("identities").write_text(json.dumps(rows))
if alpha:
    with engine.connect() as conn:
        payload=portable.export_snapshot(conn.connection.driver_connection)
        Path("internal").write_text(json.dumps(payload))
else:
    from app.services import backups
    for mode in (False,True):
        payload=backups.export(engine,mode,{"currency":"EUR"})
        Path(str(mode)+".lumen").write_bytes(base64.b64decode(payload))
engine.dispose()
"""
READ = """
from app.services import archive
from app.migrations.validation import validate
from app.migrations.recovery import integrity
from sqlalchemy import create_engine
name=sys.argv[1]
if name=='alpha':
    result=Path("alpha.db")
    initialize(create_engine("sqlite:///alpha.db"))
    with closing(sqlite3.connect(result)) as db:
        portable.restore_snapshot(db,json.loads(Path("internal").read_text()))
        assert db.execute("SELECT revision,deleted FROM lumen_records "
                          "WHERE entity='goal_tracking'").fetchone()==(2,1)
        assert db.execute("SELECT account_type FROM accounts").fetchone()==("Checking",)
    results=[result]
else:
    initialize(engine)
    engine.dispose()
    results=[Path("networth-dev.db")]
    for mode in (False,True):
        path=Path(str(mode)+".db")
        info=archive.stage(Path(str(mode)+".lumen"),path,lambda *_:None,lambda:False)
        assert info["preferences"]=={"currency":"EUR"}
        results.append(path)
for result in results:
    initialize(create_engine("sqlite:///"+result.name))
    with closing(sqlite3.connect(result)) as db:
        integrity(db)
        rekey=name=='alpha' or (name=='v1' and result.name=='False.db')
        assert validate(db)[1 if rekey else 7].units==83
        ids=db.execute("SELECT id FROM transactions ORDER BY date,id").fetchall()
        assert ids==([(1,),(2,)] if rekey else [(41,),(55,)])
        if not rekey:
            rows=[list(r) for r in db.execute("SELECT * FROM lumen_records ORDER BY record_id")]
            assert rows==json.loads(Path("identities").read_text())
"""
RECOVER = """
initialize(engine)
engine.dispose()
with closing(sqlite3.connect("networth-dev.db")) as db:
    assert db.execute("PRAGMA integrity_check").fetchall()==[("ok",)]
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
    assert db.execute("PRAGMA user_version").fetchone()==(0,)
    assert db.execute("SELECT shares FROM transactions ORDER BY date,id").fetchall()==[
        ('93',),('10',)]
    rows=[list(r) for r in db.execute("SELECT * FROM lumen_records ORDER BY record_id")]
    assert rows==json.loads(Path("../identities").read_text())
"""


def run(cwd, source, script, name):
    env = dict(
        os.environ,
        HOME=str(cwd),
        USERPROFILE=str(cwd),
        TMPDIR=str(cwd),
        XDG_DATA_HOME=str(cwd),
        XDG_CONFIG_HOME=str(cwd),
        PYTHONPATH=str(source),
        PYTHON_KEYRING_BACKEND="keyring.backends.fail.Keyring",
    )
    env.pop("LUMEN_DESKTOP", None)
    subprocess.run(
        [sys.executable, "-c", GUARD + script, name], cwd=cwd, env=env, check=True, timeout=90
    )


def main():
    for name, revision in WRITERS.items():
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            source = root / "source"
            data = subprocess.check_output(["git", "archive", revision, "app"], cwd=BACKEND)
            with tarfile.open(fileobj=io.BytesIO(data)) as archive:
                archive.extractall(source, filter="data")
            run(root, source, WRITE, name)
            run(root, BACKEND, READ, name)
            if name != "alpha":
                recovery = root / "recovery"
                recovery.mkdir()
                (copy,) = root.glob(".lumen-upgrades/*/verified.sqlite")
                shutil.copyfile(copy, recovery / "networth-dev.db")
                for _ in range(2):
                    run(recovery, source, RECOVER, name)
            print(name, revision, "passed", flush=True)


if __name__ == "__main__":
    main()
