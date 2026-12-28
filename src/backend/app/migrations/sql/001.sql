CREATE TABLE market_refresh (
	kind VARCHAR NOT NULL,
	ticker VARCHAR NOT NULL,
	received_us BIGINT NOT NULL,
	PRIMARY KEY (kind, ticker)
);

CREATE INDEX ix_market_refresh_received_us ON market_refresh (received_us);

CREATE TABLE crypto_history (
	id INTEGER NOT NULL,
	ticker VARCHAR NOT NULL,
	date DATETIME NOT NULL,
	close_price FLOAT NOT NULL,
	provider VARCHAR,
	interval VARCHAR,
	adjustment VARCHAR,
	currency VARCHAR,
	trading_date DATE,
	PRIMARY KEY (id),
	UNIQUE (ticker, date, interval, provider, adjustment, currency)
);

CREATE INDEX ix_crypto_history_date ON crypto_history (date);

CREATE TABLE equity_history (
	id INTEGER NOT NULL,
	ticker VARCHAR NOT NULL,
	date DATETIME NOT NULL,
	open_price FLOAT,
	close_price FLOAT NOT NULL,
	provider VARCHAR,
	interval VARCHAR,
	adjustment VARCHAR,
	currency VARCHAR,
	trading_date DATE,
	PRIMARY KEY (id),
	UNIQUE (ticker, date, interval, provider, adjustment, currency)
);

CREATE INDEX ix_equity_history_date ON equity_history (date);

CREATE TABLE exchange_rate_history (
	currency VARCHAR NOT NULL,
	date DATE NOT NULL,
	rate FLOAT NOT NULL,
	PRIMARY KEY (currency, date)
);

CREATE TABLE maintenance_state (
	id INTEGER NOT NULL,
	generation INTEGER NOT NULL,
	publication INTEGER NOT NULL,
	net_worth_dirty_from DATE,
	last_snapshot_date DATE,
	last_successful_refresh VARCHAR,
	last_full_reconciliation DATE,
	next_full_reconciliation DATE,
	discrepancies INTEGER,
	calculation_version INTEGER,
	last_cleanup_date DATE,
	missing_from DATE,
	PRIMARY KEY (id)
);

CREATE TABLE account_balance_history (
	account_key VARCHAR NOT NULL,
	date DATE NOT NULL,
	currency VARCHAR NOT NULL,
	balance INTEGER NOT NULL,
	cash_balance INTEGER NOT NULL,
	invested_balance INTEGER NOT NULL,
	PRIMARY KEY (account_key, date)
);

CREATE INDEX ix_account_balance_history_date ON account_balance_history (date);

CREATE TABLE net_worth_history (
	date DATE NOT NULL,
	total_assets INTEGER NOT NULL,
	total_liabilities INTEGER NOT NULL,
	net_worth INTEGER NOT NULL,
	available_cash INTEGER NOT NULL,
	invested INTEGER NOT NULL,
	equities INTEGER NOT NULL,
	crypto INTEGER NOT NULL,
	PRIMARY KEY (date)
);

CREATE TABLE users (
	id INTEGER NOT NULL,
	email VARCHAR,
	hashed_password VARCHAR,
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE TABLE accounts (
	id INTEGER NOT NULL,
	user_id INTEGER,
	name VARCHAR NOT NULL,
	portfolio BOOLEAN DEFAULT '1' NOT NULL,
	account_type VARCHAR,
	bank VARCHAR,
	created_at DATETIME,
	updated_at DATETIME,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_accounts_name ON accounts (name);

CREATE TABLE alerts (
	id INTEGER NOT NULL,
	user_id INTEGER,
	type VARCHAR(14) NOT NULL,
	severity VARCHAR(8),
	title VARCHAR NOT NULL,
	message TEXT NOT NULL,
	asset_id INTEGER,
	created_at DATETIME,
	read BOOLEAN,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE TABLE constellation_maps (
	user_id INTEGER NOT NULL,
	revision INTEGER NOT NULL,
	data JSON NOT NULL,
	PRIMARY KEY (user_id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE TABLE user_settings (
	id INTEGER NOT NULL,
	user_id INTEGER,
	config JSON NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE UNIQUE INDEX ix_user_settings_user_id ON user_settings (user_id);

CREATE TABLE holdings (
	id INTEGER NOT NULL,
	account_id INTEGER NOT NULL,
	user_id INTEGER,
	name VARCHAR,
	category VARCHAR(16) NOT NULL,
	value FLOAT NOT NULL,
	current_price FLOAT NOT NULL,
	is_liability INTEGER NOT NULL,
	attributes JSON,
	created_at DATETIME,
	updated_at DATETIME,
	PRIMARY KEY (id),
	FOREIGN KEY(account_id) REFERENCES accounts (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_holdings_account_id ON holdings (account_id);

CREATE INDEX ix_holdings_name ON holdings (name);

CREATE TABLE goals (
	id INTEGER NOT NULL,
	user_id INTEGER,
	title VARCHAR NOT NULL,
	goal_type VARCHAR(17) NOT NULL,
	term_length VARCHAR(10) NOT NULL,
	group_name VARCHAR,
	target_amount FLOAT NOT NULL,
	target_date DATETIME NOT NULL,
	linked_item_id INTEGER,
	linked_metric VARCHAR,
	initial_balance FLOAT,
	created_at DATETIME,
	updated_at DATETIME,
	tracking JSON,
	revision INTEGER DEFAULT '1' NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id),
	FOREIGN KEY(linked_item_id) REFERENCES holdings (id)
);

CREATE INDEX ix_goals_title ON goals (title);

CREATE TABLE scheduled_tasks (
	id INTEGER NOT NULL,
	user_id INTEGER,
	title VARCHAR NOT NULL,
	description TEXT,
	recurrence VARCHAR(9) NOT NULL,
	next_due DATETIME NOT NULL,
	amount FLOAT,
	asset_id INTEGER,
	completed BOOLEAN,
	details JSON,
	created_at DATETIME,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id),
	FOREIGN KEY(asset_id) REFERENCES holdings (id)
);

CREATE TABLE transactions (
	id INTEGER NOT NULL,
	ledger_item_id INTEGER NOT NULL,
	trade_type VARCHAR(8) NOT NULL,
	shares TEXT NOT NULL,
	price TEXT NOT NULL,
	link_id VARCHAR(32),
	date DATE NOT NULL,
	created_at DATETIME,
	updated_at DATETIME,
	PRIMARY KEY (id),
	FOREIGN KEY(ledger_item_id) REFERENCES holdings (id) ON DELETE CASCADE
);

CREATE INDEX ix_transactions_date ON transactions (date);

CREATE INDEX ix_transactions_link_id ON transactions (link_id);

CREATE INDEX ix_transactions_ledger_item_id ON transactions (ledger_item_id);

CREATE TABLE lumen_records (
        record_id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
        entity TEXT NOT NULL, local_id INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        deleted INTEGER NOT NULL DEFAULT 0,
        acknowledged_revision INTEGER NOT NULL DEFAULT 0
    );

CREATE UNIQUE INDEX lumen_live_record
               ON lumen_records(entity, local_id) WHERE deleted = 0;

CREATE TRIGGER lumen_accounts_add AFTER INSERT ON accounts
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('accounts', NEW.id);
            END;

CREATE TRIGGER lumen_accounts_update
                AFTER UPDATE ON accounts
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='accounts' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_accounts_delete
                AFTER DELETE ON accounts
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='accounts' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_holdings_add AFTER INSERT ON holdings
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('holdings', NEW.id);
            END;

CREATE TRIGGER lumen_holdings_update
                AFTER UPDATE ON holdings WHEN NEW.id IS NOT OLD.id OR NEW.name IS NOT OLD.name
                OR NEW.account_id IS NOT OLD.account_id OR NEW.category IS NOT OLD.category
                OR NEW.attributes IS NOT OLD.attributes
                OR NEW.is_liability IS NOT OLD.is_liability
                OR (NEW.category NOT IN ('EQUITY','CRYPTO') AND NEW.value IS NOT OLD.value)
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='holdings' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_holdings_delete
                AFTER DELETE ON holdings
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='holdings' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_transactions_add AFTER INSERT ON transactions
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('transactions', NEW.id);
            END;

CREATE TRIGGER lumen_transactions_update
                AFTER UPDATE ON transactions
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='transactions' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_transactions_delete
                AFTER DELETE ON transactions
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='transactions' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_goals_add AFTER INSERT ON goals
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('goals', NEW.id);
            END;

CREATE TRIGGER lumen_goals_update
                AFTER UPDATE ON goals
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='goals' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_goals_delete
                AFTER DELETE ON goals
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='goals' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_scheduled_tasks_add AFTER INSERT ON scheduled_tasks
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('scheduled_tasks', NEW.id);
            END;

CREATE TRIGGER lumen_scheduled_tasks_update
                AFTER UPDATE ON scheduled_tasks
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='scheduled_tasks' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_scheduled_tasks_delete
                AFTER DELETE ON scheduled_tasks
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='scheduled_tasks' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_user_settings_add AFTER INSERT ON user_settings
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('user_settings', NEW.id);
            END;

CREATE TRIGGER lumen_user_settings_update
                AFTER UPDATE ON user_settings
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.id
                    WHERE entity='user_settings' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_user_settings_delete
                AFTER DELETE ON user_settings
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='user_settings' AND local_id=OLD.id AND deleted=0;
                END;

CREATE TRIGGER lumen_constellation_maps_add AFTER INSERT ON constellation_maps
            BEGIN
                INSERT INTO lumen_records(entity, local_id) VALUES ('constellation_maps', NEW.user_id);
            END;

CREATE TRIGGER lumen_constellation_maps_update
                AFTER UPDATE ON constellation_maps
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, local_id=NEW.user_id
                    WHERE entity='constellation_maps' AND local_id=OLD.user_id AND deleted=0;
                END;

CREATE TRIGGER lumen_constellation_maps_delete
                AFTER DELETE ON constellation_maps
                BEGIN
                    UPDATE lumen_records SET revision=revision+1, deleted=1
                    WHERE entity='constellation_maps' AND local_id=OLD.user_id AND deleted=0;
                END;

CREATE INDEX ix_equity_history_resolution ON equity_history(ticker,interval,date);

CREATE INDEX ix_equity_history_day ON equity_history(ticker,interval,trading_date);

CREATE INDEX ix_crypto_history_resolution ON crypto_history(ticker,interval,date);

CREATE INDEX ix_crypto_history_day ON crypto_history(ticker,interval,trading_date);

CREATE TRIGGER dirty_transactions_INSERT
                AFTER INSERT ON transactions
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(NEW.date,'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_transactions_UPDATE
                AFTER UPDATE ON transactions
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min(NEW.date,OLD.date),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_transactions_DELETE
                AFTER DELETE ON transactions
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(OLD.date,'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_exchange_rate_history_INSERT
                AFTER INSERT ON exchange_rate_history
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(NEW.date,'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_exchange_rate_history_UPDATE
                AFTER UPDATE ON exchange_rate_history
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min(NEW.date,OLD.date),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_exchange_rate_history_DELETE
                AFTER DELETE ON exchange_rate_history
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(OLD.date,'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_equity_history_INSERT
                AFTER INSERT ON equity_history WHEN (NEW.interval='1d' OR NEW.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(coalesce(NEW.trading_date,date(NEW.date)),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_equity_history_UPDATE
                AFTER UPDATE ON equity_history WHEN (NEW.interval='1d' OR NEW.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min(coalesce(NEW.trading_date,date(NEW.date)),coalesce(OLD.trading_date,date(OLD.date))),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_equity_history_DELETE
                AFTER DELETE ON equity_history WHEN (OLD.interval='1d' OR OLD.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(coalesce(OLD.trading_date,date(OLD.date)),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_crypto_history_INSERT
                AFTER INSERT ON crypto_history WHEN (NEW.interval='1d' OR NEW.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(coalesce(NEW.trading_date,date(NEW.date)),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_crypto_history_UPDATE
                AFTER UPDATE ON crypto_history WHEN (NEW.interval='1d' OR NEW.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min(coalesce(NEW.trading_date,date(NEW.date)),coalesce(OLD.trading_date,date(OLD.date))),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_crypto_history_DELETE
                AFTER DELETE ON crypto_history WHEN (OLD.interval='1d' OR OLD.interval IS NULL)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(coalesce(OLD.trading_date,date(OLD.date)),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_accounts_INSERT
                AFTER INSERT ON accounts
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_accounts_UPDATE
                AFTER UPDATE ON accounts WHEN (OLD.portfolio IS NOT NEW.portfolio OR OLD.account_type IS NOT NEW.account_type)
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min('0001-01-01','0001-01-01'),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_accounts_DELETE
                AFTER DELETE ON accounts
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_holdings_INSERT
                AFTER INSERT ON holdings
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_holdings_UPDATE
                AFTER UPDATE ON holdings WHEN (OLD.account_id IS NOT NEW.account_id
        OR OLD.category IS NOT NEW.category OR OLD.is_liability IS NOT NEW.is_liability
        OR json_extract(OLD.attributes,'$.ticker','$.currency','$.date_purchased',
          '$.lumen_events','$.lumen_opening')
        IS NOT json_extract(NEW.attributes,'$.ticker','$.currency','$.date_purchased',
          '$.lumen_events','$.lumen_opening')
        OR (NOT EXISTS(SELECT 1 FROM transactions WHERE ledger_item_id=NEW.id)
        AND (OLD.category NOT IN ('EQUITY','CRYPTO') AND OLD.value IS NOT NEW.value
        OR json_extract(OLD.attributes,'$.holdings')
            IS NOT json_extract(NEW.attributes,'$.holdings'))))
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min('0001-01-01','0001-01-01'),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_holdings_DELETE
                AFTER DELETE ON holdings
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_user_settings_INSERT
                AFTER INSERT ON user_settings
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_user_settings_UPDATE
                AFTER UPDATE ON user_settings WHEN ((SELECT json_group_object(key,
        json_extract(value,'$.include','$.start','$.closed'))
        FROM json_each(OLD.config,'$.dashboard') WHERE type='object'
        AND (key GLOB 'a[0-9]*' OR key GLOB 'i[0-9]*')) IS NOT (SELECT json_group_object(key,
        json_extract(value,'$.include','$.start','$.closed'))
        FROM json_each(NEW.config,'$.dashboard') WHERE type='object'
        AND (key GLOB 'a[0-9]*' OR key GLOB 'i[0-9]*')))
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce(min('0001-01-01','0001-01-01'),'0001-01-01')) WHERE id=1;
                END;

CREATE TRIGGER dirty_user_settings_DELETE
                AFTER DELETE ON user_settings
                BEGIN
                    UPDATE maintenance_state SET generation=generation+1,
                      net_worth_dirty_from=min(coalesce(net_worth_dirty_from,'9999-12-31'),
                        coalesce('0001-01-01','0001-01-01')) WHERE id=1;
                END;

CREATE TABLE maintenance_log(
            id INTEGER PRIMARY KEY CHECK(id=1), result TEXT NOT NULL);

INSERT INTO maintenance_state(id,generation,publication) VALUES(1,0,0);
