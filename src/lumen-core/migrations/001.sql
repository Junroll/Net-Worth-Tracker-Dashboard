CREATE TABLE ledger (
    one INTEGER NOT NULL CHECK (one = 1),
    family TEXT NOT NULL CHECK (length(trim(family, char(9,10,11,12,13,32))) > 0 AND instr(family,char(0)) = 0),
    ledger_id BLOB NOT NULL CHECK (typeof(ledger_id) = 'blob' AND length(ledger_id) = 16),
    owner INTEGER NOT NULL DEFAULT 1 CHECK (owner >= 1),
    money_policy INTEGER NOT NULL DEFAULT 1 CHECK (money_policy >= 1),
    epoch BLOB NOT NULL CHECK (typeof(epoch) = 'blob' AND length(epoch) = 16),
    zone TEXT NOT NULL DEFAULT 'America/New_York' CHECK (length(trim(zone, char(9,10,11,12,13,32))) > 0 AND instr(zone,char(0)) = 0),
    next_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_seq >= 1),
    change_seq INTEGER NOT NULL DEFAULT 0 CHECK (change_seq >= 0),
    PRIMARY KEY (one),
    CHECK (owner = 1),
    CHECK (money_policy = 1),
    CHECK (family = 'lumen.local.rust')
) STRICT;

CREATE TABLE retired (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    kind TEXT NOT NULL CHECK (kind IN ('accounts', 'holdings', 'transactions', 'goals', 'scheduled_tasks', 'user_settings', 'constellation_maps', 'manual_event', 'goal_tracking')),
    last_rev INTEGER NOT NULL CHECK (last_rev >= 1),
    income_token BLOB CHECK (income_token IS NULL OR (typeof(income_token) = 'blob' AND length(income_token) = 16)),
    PRIMARY KEY (id),
    UNIQUE (income_token),
    CHECK (income_token IS NULL OR kind = 'scheduled_tasks')
) STRICT, WITHOUT ROWID;

CREATE TABLE intent (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    epoch BLOB NOT NULL CHECK (typeof(epoch) = 'blob' AND length(epoch) = 16),
    request BLOB NOT NULL CHECK (typeof(request) = 'blob' AND length(request) = 32),
    result TEXT NOT NULL CHECK (CASE WHEN json_valid(result) THEN json_type(result) IN ('object') ELSE 0 END),
    PRIMARY KEY (id)
) STRICT, WITHOUT ROWID;

CREATE TABLE occurrence (
    task_id BLOB NOT NULL CHECK (typeof(task_id) = 'blob' AND length(task_id) = 16),
    due TEXT NOT NULL CHECK (due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(due,char(0)) = 0),
    outcome TEXT NOT NULL CHECK (outcome IN ('posted', 'skipped', 'completed', 'advanced')),
    posting_id BLOB CHECK (posting_id IS NULL OR (typeof(posting_id) = 'blob' AND length(posting_id) = 16)),
    successor_id BLOB CHECK (successor_id IS NULL OR (typeof(successor_id) = 'blob' AND length(successor_id) = 16)),
    PRIMARY KEY (task_id,due),
    CHECK ((outcome = 'posted') = (posting_id IS NOT NULL)),
    CHECK ((outcome = 'completed') = (successor_id IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX occurrence_posting_id ON occurrence(posting_id) WHERE posting_id IS NOT NULL;
CREATE UNIQUE INDEX occurrence_successor_id ON occurrence(successor_id) WHERE successor_id IS NOT NULL;
CREATE UNIQUE INDEX occurrence_task_id ON occurrence(task_id) WHERE outcome = 'completed';

CREATE TABLE account (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    position INTEGER NOT NULL CHECK (position >= 1),
    name TEXT NOT NULL CHECK (length(trim(name, char(9,10,11,12,13,32))) > 0 AND instr(name,char(0)) = 0),
    portfolio INTEGER NOT NULL CHECK (portfolio IN (0,1)),
    account_type TEXT NOT NULL CHECK (account_type IN ('Checking', 'Savings', 'Physical cash', 'Other cash', 'Loan', 'Other liability', 'Credit card', 'Property', 'Vehicle', 'Money owed to me', 'Other asset', 'Brokerage', 'Retirement', 'Education', 'Crypto', 'Other investment')),
    bank TEXT,
    meta TEXT NOT NULL DEFAULT '{}' CHECK (CASE WHEN json_valid(meta) THEN json_type(meta) IN ('object') ELSE 0 END),
    created_at INTEGER,
    updated_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (position)
) STRICT, WITHOUT ROWID;

CREATE TABLE holding (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    account_id BLOB NOT NULL CHECK (typeof(account_id) = 'blob' AND length(account_id) = 16),
    position INTEGER NOT NULL CHECK (position >= 1),
    name TEXT,
    category TEXT NOT NULL CHECK (category IN ('CASH_CHECKING', 'CASH_SAVINGS', 'REAL_ESTATE', 'VEHICLE', 'EQUITY', 'CRYPTO', 'CUSTOM_ASSET', 'MORTGAGE', 'CREDIT_CARD', 'AUTO_LOAN', 'STUDENT_LOAN', 'CUSTOM_LIABILITY')),
    is_liability INTEGER NOT NULL CHECK (is_liability IN (0,1)),
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' AND instr(currency,char(0)) = 0),
    opened TEXT CHECK (opened IS NULL OR (opened GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(opened,char(0)) = 0)),
    instrument_id BLOB CHECK (instrument_id IS NULL OR (typeof(instrument_id) = 'blob' AND length(instrument_id) = 16)),
    opening_amount INTEGER CHECK (opening_amount IS NULL OR (opening_amount >= 0)),
    snapshot_amount INTEGER CHECK (snapshot_amount IS NULL OR (snapshot_amount >= 0)),
    snapshot_units TEXT CHECK (snapshot_units IS NULL OR (length(snapshot_units) BETWEEN 1 AND 130 AND instr(snapshot_units,char(0)) = 0
        AND snapshot_units NOT GLOB '*[^0-9.]*' AND snapshot_units NOT GLOB '*.*.*' AND snapshot_units GLOB '[0-9]*'
        AND snapshot_units GLOB '*[0-9]' AND snapshot_units NOT GLOB '0[0-9]*' AND snapshot_units NOT GLOB '*.*0')),
    snapshot_price TEXT CHECK (snapshot_price IS NULL OR (length(snapshot_price) BETWEEN 1 AND 130 AND instr(snapshot_price,char(0)) = 0
        AND snapshot_price NOT GLOB '*[^0-9.]*' AND snapshot_price NOT GLOB '*.*.*' AND snapshot_price GLOB '[0-9]*'
        AND snapshot_price GLOB '*[0-9]' AND snapshot_price NOT GLOB '0[0-9]*' AND snapshot_price NOT GLOB '*.*0')),
    fallback_price TEXT CHECK (fallback_price IS NULL OR (length(fallback_price) BETWEEN 1 AND 130 AND instr(fallback_price,char(0)) = 0
        AND fallback_price NOT GLOB '*[^0-9.]*' AND fallback_price NOT GLOB '*.*.*' AND fallback_price GLOB '[0-9]*'
        AND fallback_price GLOB '*[0-9]' AND fallback_price NOT GLOB '0[0-9]*' AND fallback_price NOT GLOB '*.*0')),
    attrs TEXT CHECK (attrs IS NULL OR (CASE WHEN json_valid(attrs) THEN json_type(attrs) IN ('object','null') ELSE 0 END)),
    created_at INTEGER,
    updated_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (account_id,position),
    FOREIGN KEY (account_id) REFERENCES account(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (instrument_id) REFERENCES instrument(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK ((category IN ('EQUITY','CRYPTO')) = (instrument_id IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX holding_instrument_id ON holding(instrument_id);

CREATE TABLE posting (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    holding_id BLOB NOT NULL CHECK (typeof(holding_id) = 'blob' AND length(holding_id) = 16),
    seq INTEGER NOT NULL CHECK (seq >= 1),
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    side TEXT NOT NULL CHECK (length(trim(side, char(9,10,11,12,13,32))) > 0 AND instr(side,char(0)) = 0),
    cash INTEGER CHECK (cash IS NULL OR (cash > 0)),
    units TEXT CHECK (units IS NULL OR (length(units) BETWEEN 1 AND 130 AND instr(units,char(0)) = 0
        AND units NOT GLOB '*[^0-9.]*' AND units NOT GLOB '*.*.*' AND units GLOB '[0-9]*'
        AND units GLOB '*[0-9]' AND units NOT GLOB '0[0-9]*' AND units NOT GLOB '*.*0' AND units <> '0')),
    price TEXT CHECK (price IS NULL OR (length(price) BETWEEN 1 AND 130 AND instr(price,char(0)) = 0
        AND price NOT GLOB '*[^0-9.]*' AND price NOT GLOB '*.*.*' AND price GLOB '[0-9]*'
        AND price GLOB '*[0-9]' AND price NOT GLOB '0[0-9]*' AND price NOT GLOB '*.*0')),
    pair_id BLOB CHECK (pair_id IS NULL OR (typeof(pair_id) = 'blob' AND length(pair_id) = 16)),
    income_token BLOB CHECK (income_token IS NULL OR (typeof(income_token) = 'blob' AND length(income_token) = 16)),
    annotation TEXT CHECK (annotation IS NULL OR (CASE WHEN json_valid(annotation) THEN json_type(annotation) IN ('object','null') ELSE 0 END)),
    created_at INTEGER,
    updated_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (seq),
    FOREIGN KEY (holding_id) REFERENCES holding(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK ((side IN ('DEPOSIT','WITHDRAW') AND cash IS NOT NULL AND units IS NULL AND price IS NULL)
        OR (side IN ('BUY','SELL') AND cash IS NULL AND units IS NOT NULL AND price IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX posting_holding_id_day_seq ON posting(holding_id,day,seq);
CREATE INDEX posting_day_seq ON posting(day,seq);
CREATE INDEX posting_pair_id ON posting(pair_id) WHERE pair_id IS NOT NULL;
CREATE INDEX posting_income_token_day ON posting(income_token,day) WHERE income_token IS NOT NULL;

CREATE TABLE manual_event (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    holding_id BLOB NOT NULL CHECK (typeof(holding_id) = 'blob' AND length(holding_id) = 16),
    seq INTEGER NOT NULL CHECK (seq >= 1),
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    kind TEXT NOT NULL CHECK (kind IN ('Valuation', 'Statement', 'Charge', 'Borrow', 'Payment', 'Repayment')),
    amount INTEGER NOT NULL CHECK (amount >= 0),
    note TEXT,
    statement_id BLOB CHECK (statement_id IS NULL OR (typeof(statement_id) = 'blob' AND length(statement_id) = 16)),
    cash_posting_id BLOB CHECK (cash_posting_id IS NULL OR (typeof(cash_posting_id) = 'blob' AND length(cash_posting_id) = 16)),
    PRIMARY KEY (id),
    UNIQUE (holding_id,seq),
    UNIQUE (cash_posting_id),
    FOREIGN KEY (holding_id) REFERENCES holding(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (statement_id) REFERENCES manual_event(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (cash_posting_id) REFERENCES posting(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK (statement_id IS NULL OR (kind = 'Payment' AND statement_id <> id))
) STRICT, WITHOUT ROWID;
CREATE INDEX manual_event_statement_id ON manual_event(statement_id);

CREATE TABLE goal (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    position INTEGER NOT NULL CHECK (position >= 1),
    color_seed INTEGER NOT NULL,
    title TEXT NOT NULL CHECK (length(trim(title, char(9,10,11,12,13,32))) > 0 AND instr(title,char(0)) = 0),
    goal_type TEXT NOT NULL CHECK (goal_type IN ('TARGET_BALANCE', 'LIABILITY_PAYDOWN')),
    term_length TEXT NOT NULL CHECK (term_length IN ('SHORT_TERM', 'LONG_TERM')),
    group_name TEXT,
    target INTEGER NOT NULL CHECK (target >= 0),
    deadline TEXT CHECK (deadline IS NULL OR (deadline GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(deadline,char(0)) = 0)),
    holding_id BLOB CHECK (holding_id IS NULL OR (typeof(holding_id) = 'blob' AND length(holding_id) = 16)),
    linked_metric TEXT,
    initial INTEGER CHECK (initial IS NULL OR (initial >= 0)),
    tracking TEXT CHECK (tracking IS NULL OR (CASE WHEN json_valid(tracking) THEN json_type(tracking) IN ('object','null') ELSE 0 END)),
    created_at INTEGER,
    updated_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (position),
    FOREIGN KEY (holding_id) REFERENCES holding(id) ON UPDATE RESTRICT ON DELETE RESTRICT
) STRICT, WITHOUT ROWID;

CREATE TABLE graph (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    one INTEGER NOT NULL DEFAULT 1 CHECK (one = 1),
    data TEXT NOT NULL CHECK (CASE WHEN json_valid(data) THEN json_type(data) IN ('object') ELSE 0 END),
    PRIMARY KEY (id),
    UNIQUE (one)
) STRICT, WITHOUT ROWID;

CREATE TABLE task (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    position INTEGER NOT NULL CHECK (position >= 1),
    kind TEXT NOT NULL CHECK (kind IN ('legacy', 'occurrence', 'template', 'income')),
    title TEXT NOT NULL CHECK (length(trim(title, char(9,10,11,12,13,32))) > 0 AND instr(title,char(0)) = 0),
    description TEXT,
    repeat TEXT NOT NULL CHECK (repeat IN ('Never', 'Daily', 'Weekly', 'Biweekly', 'Monthly', 'Quarterly', 'Semiannually', 'Annually')),
    due TEXT NOT NULL CHECK (due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(due,char(0)) = 0),
    legacy_due_at INTEGER,
    amount INTEGER CHECK (amount IS NULL OR (amount >= 0)),
    completed INTEGER DEFAULT 0 CHECK (completed IS NULL OR (completed IN (0,1))),
    account_id BLOB CHECK (account_id IS NULL OR (typeof(account_id) = 'blob' AND length(account_id) = 16)),
    other_id BLOB CHECK (other_id IS NULL OR (typeof(other_id) = 'blob' AND length(other_id) = 16)),
    holding_id BLOB CHECK (holding_id IS NULL OR (typeof(holding_id) = 'blob' AND length(holding_id) = 16)),
    income_token BLOB CHECK (income_token IS NULL OR (typeof(income_token) = 'blob' AND length(income_token) = 16)),
    details TEXT CHECK (details IS NULL OR (CASE WHEN json_valid(details) THEN json_type(details) IN ('object','null') ELSE 0 END)),
    created_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (position),
    UNIQUE (income_token),
    FOREIGN KEY (account_id) REFERENCES account(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (other_id) REFERENCES account(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (holding_id) REFERENCES holding(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK ((kind = 'income') = (income_token IS NOT NULL)),
    CHECK ((kind = 'legacy') = (legacy_due_at IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX task_due_position ON task(due,position);

CREATE TABLE settings (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    one INTEGER NOT NULL DEFAULT 1 CHECK (one = 1),
    config TEXT NOT NULL DEFAULT '{}' CHECK (CASE WHEN json_valid(config) THEN json_type(config) IN ('object') ELSE 0 END),
    PRIMARY KEY (id),
    UNIQUE (one)
) STRICT, WITHOUT ROWID;

CREATE TABLE budget (
    one INTEGER NOT NULL DEFAULT 1 CHECK (one = 1),
    rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0),
    data TEXT NOT NULL CHECK (CASE WHEN json_valid(data) THEN json_type(data) IN ('object') ELSE 0 END),
    PRIMARY KEY (one)
) STRICT;

CREATE TABLE instrument (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    kind TEXT NOT NULL CHECK (kind IN ('EQUITY', 'CRYPTO')),
    symbol TEXT NOT NULL CHECK (length(trim(symbol, char(9,10,11,12,13,32))) > 0 AND instr(symbol,char(0)) = 0),
    venue TEXT NOT NULL CHECK (length(trim(venue, char(9,10,11,12,13,32))) > 0 AND instr(venue,char(0)) = 0),
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' AND instr(currency,char(0)) = 0),
    zone TEXT NOT NULL CHECK (length(trim(zone, char(9,10,11,12,13,32))) > 0 AND instr(zone,char(0)) = 0),
    provider TEXT NOT NULL CHECK (length(trim(provider, char(9,10,11,12,13,32))) > 0 AND instr(provider,char(0)) = 0),
    basis TEXT NOT NULL CHECK (length(trim(basis, char(9,10,11,12,13,32))) > 0 AND instr(basis,char(0)) = 0),
    received_at INTEGER,
    PRIMARY KEY (id),
    UNIQUE (kind,symbol,venue,currency)
) STRICT, WITHOUT ROWID;

CREATE TABLE bar (
    instrument_id BLOB NOT NULL CHECK (typeof(instrument_id) = 'blob' AND length(instrument_id) = 16),
    provider TEXT NOT NULL CHECK (length(trim(provider, char(9,10,11,12,13,32))) > 0 AND instr(provider,char(0)) = 0),
    basis TEXT NOT NULL CHECK (length(trim(basis, char(9,10,11,12,13,32))) > 0 AND instr(basis,char(0)) = 0),
    span TEXT NOT NULL CHECK (span IN ('1d', '1h', '5m', '1m')),
    slot INTEGER NOT NULL,
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    source_at INTEGER,
    observed_at INTEGER,
    feed TEXT NOT NULL CHECK (length(trim(feed, char(9,10,11,12,13,32))) > 0 AND instr(feed,char(0)) = 0),
    origin TEXT NOT NULL CHECK (length(trim(origin, char(9,10,11,12,13,32))) > 0 AND instr(origin,char(0)) = 0),
    source_span TEXT CHECK (source_span IS NULL OR (length(trim(source_span, char(9,10,11,12,13,32))) > 0 AND instr(source_span,char(0)) = 0)),
    status TEXT NOT NULL CHECK (length(trim(status, char(9,10,11,12,13,32))) > 0 AND instr(status,char(0)) = 0),
    coverage TEXT CHECK (coverage IS NULL OR (CASE WHEN json_valid(coverage) THEN json_type(coverage) IN ('object') ELSE 0 END)),
    source_rev TEXT,
    open TEXT CHECK (open IS NULL OR (length(open) BETWEEN 1 AND 130 AND instr(open,char(0)) = 0
        AND open NOT GLOB '*[^0-9.]*' AND open NOT GLOB '*.*.*' AND open GLOB '[0-9]*'
        AND open GLOB '*[0-9]' AND open NOT GLOB '0[0-9]*' AND open NOT GLOB '*.*0' AND open <> '0')),
    close TEXT CHECK (close IS NULL OR (length(close) BETWEEN 1 AND 130 AND instr(close,char(0)) = 0
        AND close NOT GLOB '*[^0-9.]*' AND close NOT GLOB '*.*.*' AND close GLOB '[0-9]*'
        AND close GLOB '*[0-9]' AND close NOT GLOB '0[0-9]*' AND close NOT GLOB '*.*0' AND close <> '0')),
    changes INTEGER NOT NULL DEFAULT 0 CHECK (changes >= 0),
    prior TEXT CHECK (prior IS NULL OR (CASE WHEN json_valid(prior) THEN json_type(prior) IN ('object') ELSE 0 END)),
    PRIMARY KEY (instrument_id,provider,basis,span,slot),
    FOREIGN KEY (instrument_id) REFERENCES instrument(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK (start_at < end_at),
    CHECK ((changes = 0) = (prior IS NULL)),
    CHECK ((status = 'gap' AND open IS NULL AND close IS NULL) OR (status <> 'gap' AND close IS NOT NULL)),
    CHECK ((origin = 'direct' AND source_span IS NOT NULL AND source_span = span
         AND coverage IS NULL AND source_at IS NOT NULL AND feed <> 'mixed'
         AND status IN ('confirmed','provisional','gap'))
        OR (origin = 'derived' AND span = '1h' AND source_span IS NOT NULL AND source_span = '5m'
         AND coverage IS NOT NULL AND source_at IS NULL AND source_rev IS NULL
         AND status IN ('confirmed','provisional','gap'))
        OR (origin = 'legacy' AND source_span IS NULL AND coverage IS NULL AND status IN ('legacy','gap')))
) STRICT, WITHOUT ROWID;
CREATE INDEX bar_span_day_instrument_id ON bar(span,day,instrument_id);

CREATE TABLE fx (
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' AND instr(currency,char(0)) = 0),
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    rate TEXT NOT NULL CHECK (length(rate) BETWEEN 1 AND 130 AND instr(rate,char(0)) = 0
        AND rate NOT GLOB '*[^0-9.]*' AND rate NOT GLOB '*.*.*' AND rate GLOB '[0-9]*'
        AND rate GLOB '*[0-9]' AND rate NOT GLOB '0[0-9]*' AND rate NOT GLOB '*.*0' AND rate <> '0'),
    source TEXT NOT NULL CHECK (source IN ('legacy', 'frankfurter', 'manual')),
    observed_at INTEGER,
    PRIMARY KEY (currency,day),
    CHECK (currency <> 'USD' OR rate = '1')
) STRICT, WITHOUT ROWID;

CREATE TABLE alert (
    id BLOB NOT NULL CHECK (typeof(id) = 'blob' AND length(id) = 16),
    position INTEGER NOT NULL CHECK (position >= 1),
    type TEXT NOT NULL CHECK (type IN ('PRICE_ALERT', 'GOAL_MILESTONE', 'BALANCE_CHANGE')),
    severity TEXT CHECK (severity IS NULL OR (severity IN ('info', 'warning', 'critical'))),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    goal_id BLOB CHECK (goal_id IS NULL OR (typeof(goal_id) = 'blob' AND length(goal_id) = 16)),
    holding_id BLOB CHECK (holding_id IS NULL OR (typeof(holding_id) = 'blob' AND length(holding_id) = 16)),
    retired_id BLOB CHECK (retired_id IS NULL OR (typeof(retired_id) = 'blob' AND length(retired_id) = 16)),
    level INTEGER CHECK (level IS NULL OR (level >= 1)),
    created_at INTEGER,
    is_read INTEGER DEFAULT 0 CHECK (is_read IS NULL OR (is_read IN (0,1))),
    PRIMARY KEY (id),
    UNIQUE (position),
    FOREIGN KEY (goal_id) REFERENCES goal(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (holding_id) REFERENCES holding(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    FOREIGN KEY (retired_id) REFERENCES retired(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK ((goal_id IS NOT NULL) + (holding_id IS NOT NULL) + (retired_id IS NOT NULL) <= 1),
    CHECK (goal_id IS NULL OR type = 'GOAL_MILESTONE'),
    CHECK (holding_id IS NULL OR type IN ('BALANCE_CHANGE','PRICE_ALERT')),
    CHECK ((type = 'GOAL_MILESTONE' AND ((level IS NOT NULL AND level IN (25,50,75,100))
         OR (goal_id IS NULL AND retired_id IS NULL AND level IS NULL)))
        OR (type <> 'GOAL_MILESTONE' AND level IS NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX alert_created_at_position ON alert(created_at,position);
CREATE INDEX alert_type_holding_id_created_at ON alert(type,holding_id,created_at);
CREATE UNIQUE INDEX alert_goal_id_level ON alert(goal_id,level) WHERE goal_id IS NOT NULL;

CREATE TABLE worker (
    one INTEGER NOT NULL DEFAULT 1 CHECK (one = 1),
    input_rev INTEGER NOT NULL DEFAULT 0 CHECK (input_rev >= 0),
    dirty_from TEXT CHECK (dirty_from IS NULL OR (dirty_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(dirty_from,char(0)) = 0)),
    through_day TEXT CHECK (through_day IS NULL OR (through_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(through_day,char(0)) = 0)),
    refreshed_at INTEGER,
    reconciled_day TEXT CHECK (reconciled_day IS NULL OR (reconciled_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(reconciled_day,char(0)) = 0)),
    next_check TEXT CHECK (next_check IS NULL OR (next_check GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(next_check,char(0)) = 0)),
    discrepancies INTEGER CHECK (discrepancies IS NULL OR (discrepancies >= 0)),
    calc_version INTEGER CHECK (calc_version IS NULL OR (calc_version >= 1)),
    cleaned_day TEXT CHECK (cleaned_day IS NULL OR (cleaned_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(cleaned_day,char(0)) = 0)),
    missing_from TEXT CHECK (missing_from IS NULL OR (missing_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(missing_from,char(0)) = 0)),
    evaluated_day TEXT CHECK (evaluated_day IS NULL OR (evaluated_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(evaluated_day,char(0)) = 0)),
    last_result TEXT CHECK (last_result IS NULL OR (CASE WHEN json_valid(last_result) THEN json_type(last_result) IN ('object') ELSE 0 END)),
    PRIMARY KEY (one)
) STRICT;

CREATE TABLE account_day (
    account_id BLOB NOT NULL CHECK (typeof(account_id) = 'blob' AND length(account_id) = 16),
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' AND instr(currency,char(0)) = 0),
    balance INTEGER NOT NULL,
    cash INTEGER NOT NULL,
    invested INTEGER NOT NULL,
    PRIMARY KEY (account_id,day),
    FOREIGN KEY (account_id) REFERENCES account(id) ON UPDATE RESTRICT ON DELETE RESTRICT
) STRICT, WITHOUT ROWID;
CREATE INDEX account_day_day ON account_day(day);

CREATE TABLE worth_day (
    day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND instr(day,char(0)) = 0),
    assets INTEGER NOT NULL,
    liabilities INTEGER NOT NULL,
    net INTEGER NOT NULL,
    cash INTEGER NOT NULL,
    invested INTEGER NOT NULL,
    equities INTEGER NOT NULL,
    crypto INTEGER NOT NULL,
    PRIMARY KEY (day)
) STRICT, WITHOUT ROWID;
