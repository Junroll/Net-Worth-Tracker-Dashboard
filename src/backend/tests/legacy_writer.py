"""Independent pre-version writer from de44c7a. Keep out of the packaged application."""

from sqlalchemy import create_engine

from app.services.change_tracking import ENTITIES
from app.storage import Base


def write(path):
    engine = create_engine(f"sqlite:///{path}")
    try:
        Base.metadata.create_all(engine)
        install_change_tracking(engine)
        with engine.begin() as connection:
            for name in ("equity_history", "crypto_history"):
                connection.exec_driver_sql(
                    f"CREATE INDEX IF NOT EXISTS ix_{name}_resolution "
                    f"ON {name}(ticker,interval,date)"
                )
                connection.exec_driver_sql(
                    f"CREATE INDEX IF NOT EXISTS ix_{name}_day "
                    f"ON {name}(ticker,interval,trading_date)"
                )

            install(connection.exec_driver_sql)
            connection.exec_driver_sql("""CREATE TABLE IF NOT EXISTS maintenance_log(
                id INTEGER PRIMARY KEY CHECK(id=1), result TEXT NOT NULL)""")
    finally:
        engine.dispose()


def install_change_tracking(engine):
    """Backfill existing rows once. Keep revisions atomic with inserts, updates and deletes."""
    with engine.begin() as con:
        install_triggers(con.exec_driver_sql)


def install_triggers(execute):
    execute("""CREATE TABLE IF NOT EXISTS lumen_records (
        record_id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
        entity TEXT NOT NULL, local_id INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted INTEGER NOT NULL DEFAULT 0,
        acknowledged_revision INTEGER NOT NULL DEFAULT 0
    )""")
    # SQLite can reuse an integer key. Deleted records retain their own immutable ID.
    execute("""CREATE UNIQUE INDEX IF NOT EXISTS lumen_live_record
               ON lumen_records(entity, local_id) WHERE deleted = 0""")
    for table, key in ENTITIES.items():
        execute(f"""INSERT INTO lumen_records(entity, local_id)
            SELECT '{table}', source.{key} FROM {table} AS source
            WHERE NOT EXISTS (SELECT 1 FROM lumen_records WHERE entity='{table}'
            AND local_id=source.{key} AND deleted=0)""")
        execute(f"""CREATE TRIGGER IF NOT EXISTS lumen_{table}_add AFTER INSERT ON {table}
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('{table}', NEW.{key});
            END""")
        condition = ""
        if table == "holdings":
            condition = """WHEN NEW.id IS NOT OLD.id OR NEW.name IS NOT OLD.name
                OR NEW.account_id IS NOT OLD.account_id OR NEW.category IS NOT OLD.category
                OR NEW.attributes IS NOT OLD.attributes
                OR NEW.is_liability IS NOT OLD.is_liability
                OR (NEW.category NOT IN ('EQUITY','CRYPTO') AND NEW.value IS NOT OLD.value)"""
        for event, assignment in (
            ("UPDATE", f"local_id=NEW.{key}"),
            ("DELETE", "deleted=1"),
        ):
            action = event.lower()
            execute(f"""CREATE TRIGGER IF NOT EXISTS lumen_{table}_{action}
                AFTER {event} ON {table} {condition if event == "UPDATE" else ""}
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, {assignment}
                    WHERE entity='{table}' AND local_id=OLD.{key} AND deleted=0;
                END""")


def install(execute):
    execute("INSERT OR IGNORE INTO maintenance_state(id,generation,publication) VALUES(1,0,0)")

    def track(table, field, guard="", changed=""):
        for event, prefix in (("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD")):
            start = field.replace("@", prefix)
            conditions = [guard.replace("@", prefix)] if guard else []
            if event == "UPDATE":
                start = f"min({start},{field.replace('@', 'OLD')})"
                if changed:
                    conditions.append(changed)
            when = "WHEN " + " AND ".join(f"({c})" for c in conditions) if conditions else ""
            execute(f"""CREATE TRIGGER IF NOT EXISTS dirty_{table}_{event}
                AFTER {event} ON {table} {when}
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce({start},'0001-01-01')) WHERE id=1;
                END""")

    track("transactions", "@.date")
    track("exchange_rate_history", "@.date")
    for table in ("equity_history", "crypto_history"):
        track(
            table, "coalesce(@.trading_date,date(@.date))", "@.interval='1d' OR @.interval IS NULL"
        )
    track(
        "accounts",
        "'0001-01-01'",
        changed="OLD.portfolio IS NOT NEW.portfolio OR OLD.account_type IS NOT NEW.account_type",
    )
    track(
        "holdings",
        "'0001-01-01'",
        changed="""OLD.account_id IS NOT NEW.account_id
        OR OLD.category IS NOT NEW.category OR OLD.is_liability IS NOT NEW.is_liability
        OR json_extract(OLD.attributes,'$.ticker','$.currency','$.date_purchased',
          '$.lumen_events','$.lumen_opening')
        IS NOT json_extract(NEW.attributes,'$.ticker','$.currency','$.date_purchased',
          '$.lumen_events','$.lumen_opening')
        OR (NOT EXISTS(SELECT 1 FROM transactions WHERE ledger_item_id=NEW.id)
        AND (OLD.category NOT IN ('EQUITY','CRYPTO') AND OLD.value IS NOT NEW.value
        OR json_extract(OLD.attributes,'$.holdings')
            IS NOT json_extract(NEW.attributes,'$.holdings')))""",
    )
    # Ignore cosmetic changes, task settings and account review timestamps.
    projection = """(SELECT json_group_object(key,
        json_extract(value,'$.include','$.start','$.closed'))
        FROM json_each(@.config,'$.dashboard') WHERE type='object'
        AND (key GLOB 'a[0-9]*' OR key GLOB 'i[0-9]*'))"""
    track(
        "user_settings",
        "'0001-01-01'",
        changed=projection.replace("@", "OLD") + " IS NOT " + projection.replace("@", "NEW"),
    )
