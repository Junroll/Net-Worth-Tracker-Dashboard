"""Local record identity and revision tracking. No remote transport or account required."""

# Only private entities are eligible. Quote caches and derived alerts stay on the device.
ENTITIES = {
    "accounts": "id",
    "holdings": "id",
    "transactions": "id",
    "goals": "id",
    "scheduled_tasks": "id",
    "user_settings": "id",
    "constellation_maps": "user_id",
}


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
