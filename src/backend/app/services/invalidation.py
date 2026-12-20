"""Mark history in the same transaction as the source edit, across every write path."""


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
