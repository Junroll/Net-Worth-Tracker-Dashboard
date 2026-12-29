# Lumen architecture

## Desktop edition boundary

The [desktop build](DEVELOPMENT.md) selects a single edition in `desktop-variant.mjs`. It derives a Tauri merge patch from the shared production configuration, supplies typed Vite metadata, generates installer graphics from the original SVG and freezes the same identifier into PyInstaller. The shell checks the configured identity before selecting the OS-local profile. The service checks the working directory before importing the ORM. No API request, backup or runtime edition variable chooses the ledger.

Lab excludes the updater dependency, native commands, plugin configuration, timer and frontend update controls. Production retains the existing client and trusted download location. The release workflow accepts only confirmed main builds. A read-only reusable job builds the packages before the protected publication job can access credentials. See [desktop updates](UPDATES.md).

## From an entry to the dashboard

1. Vite starts `src/frontend/src/main.tsx`. React renders the navigation, dashboard and page components in `App.tsx`. The controllers in `src/ui` use explicit ES imports. The transport in `src/core/transport.ts` sends dashboard commands over the Vite proxy in browser development or through the desktop process pipes.
2. FastAPI validates input and stores accounts, holdings and their transactions in SQLite via SQLAlchemy. Trade quantity represents shares or coins. For cash entries it represents the amount. Current stored totals are snapshots. Some older records contain only snapshots.
3. The portfolio service in `src/backend/app/services/portfolio.py` groups signed transaction quantities by ledger ID and reads the latest prices in batches, separately for equities and crypto. The timestamp and then row ID break price ties. Prices are shared by ticker within each market. Positions belong to the user.
4. The portfolio endpoint returns items, asset and liability totals, net worth and asset distribution in one response. The distribution route remains available for older clients. The ledger list and goal progress use the same valuation logic. Goal alerts consume the goal results.
5. Normal portfolio reads leave stored values alone. Explicit ledger sync and historical price backfills use the reconciliation function to update tracked balances. Manual values such as a car or loan survive sync. An actual zero after a sale or withdrawal overrides a stale snapshot. An absent transaction history retains the stored cash balance or recorded quantity.
6. The dashboard groups holdings by the required account foreign key. Browser views share a cached daily ledger replay. A holding without an earlier market quote uses its execution price. Manual snapshots start on the purchase or creation date. Account display settings and transaction annotations live in the local user's dashboard settings. Manual asset and debt changes are dated entries in ledger attributes.

## Backend responsibilities

- `routes/dashboard.py` owns the HTTP responses and transaction boundary for browser and desktop commands. `schemas/dashboard.py` validates the request shape. `services/dashboard.py` builds read snapshots and `services/dashboard_commands.py` coordinates writes, including bucket checks before commit.
- `services/accounts.py` manages account groups, rates and deletion guards. `services/holdings.py` creates positions. `services/postings.py` coordinates transfers, trades, classification and reversal. `services/balance_events.py` replays dated assets, liabilities and statement links.
- `services/ledger.py` handles opening position edits from the ledger API. Both entry points use `services/transactions.py` for linked cash movements and validation, `services/books.py` for decimal arithmetic and `services/portfolio.py` for valuation.
- `services/goals.py` provides progress to the public goals API and alert scheduler. `services/goal_tracking.py` handles dashboard sources, contributions and revision checks. Existing goals without tracking metadata remain readable.
- `services/market_data.py` runs startup refresh, periodic refresh and new-symbol backfills. Only the provider adapter contacts Yahoo. The local owner ID lives in `app/local.py`.

## Transaction rules

- The transactions service writes an initial position or later trade and its optional linked cash movement in one database transaction. A shared link ID allows either side to be reversed. External trades affect only the investment.
- The books service uses weighted-average cost for performance reporting. A sale releases proportional basis and realizes the difference between proceeds and that basis. This calculation does not identify tax lots.
- Transaction quantities and prices use decimal arithmetic and SQLite text storage. Linked cash movements round to cents. Quotes, cached ledger values and numeric API output still use floating point.
- Financial dates use the New York calendar. Intraday totals use the day's position at every price point because execution times are unknown. Daily history combines activity and the last available quote for each day with updates.
- The [versioned SQLite runner](MIGRATIONS.md) reserves the ledger, recognizes its catalog and verifies recovery before an upgrade. The service holds the reservation through shutdown. Archive staging creates a separate disposable schema from the same SQL.

## Background jobs and preferences

Once validation succeeds, FastAPI starts background refresh in development and schedules a five-minute heartbeat for market updates, alert checks and recurring tasks. Desktop defers refresh until its first dashboard response. Most route tests bypass the lifespan. Startup tests use disposable profiles.

The settings API accepts duplicate-entry preferences, balance threshold, cooldown and evaluation mode. The scheduler owns its last evaluation date. The dashboard ignores the old view selection and clears its two flags on the next dashboard settings write. Unknown schema objects prevent startup. A recognized historical card receipt stays inert.

## Lumen Local

The TypeScript ledger replays dated entries with an injected price lookup. The Python service remains responsible for durable writes, validation, scheduled jobs and the API's own valuations. Keep both implementations under regression tests during migration. The browser controller caches projections only until the next snapshot. Constellations uses a separate graph module for ordering and layout. Its SQLAlchemy record lives in `app/models/constellation.py`.

The local market provider receives asset class, symbols and time windows. Yahoo-specific mapping is isolated in `market_provider.py`. Daily prices use the existing adjusted convention. The equity and crypto tables retain legacy rows with unknown metadata. The first refresh can fetch a new daily baseline for legacy holdings. New quotes carry source, interval, adjustment, trading date and currency. Repeated fetches update the same bar. A new provider must use compatible price semantics or introduce an explicit history conversion before activation. Local does not call a Lumen price server.

## Historical projections

SQLite stores account balances in native currency cents and net worth in USD cents. The daily tables are disposable projections of ledger events, daily closes and dated FX. The frontend reads these projections for completed days and replays the ledger for live or uncached values. Holdings and trades use the financial day because the ledger has no intraday execution times.

Source triggers advance the generation in `maintenance_state` and retain the earliest dirty date. Structural changes can invalidate the entire history. A debounced worker and the five-minute heartbeat check the pending date, day rollover and six-month deadline. A generation check rejects stale work before publishing both tables in one transaction. Missing inputs preserve the last complete generation. Startup and nightly maintenance fetch provider history, retry missing ranges and remove covered intraday data. Increment `VERSION` in `services/snapshots.py` whenever changing the valuation rules to force a full verification on upgrade.

## Local record identity

The SQLite ledger uses local integer keys. The `lumen_records` table associates [explicitly tracked rows](../src/backend/app/services/change_tracking.py) with stable random IDs and tracks revisions and deletion markers transactionally, including when a local key is reused. Market caches stay outside this table. There is no uploader or subscription check. The internal portable snapshot service translates linked IDs in settings, goals and constellations and restores into an empty destination for one owner. An optional fx collection carries USD reference rates. That internal transfer omits credentials, alerts, price caches, projections, acknowledgements and the alert evaluation date. It carries scheduled tasks and income details.

Current v2 standard and complete files retain local keys, tracking acknowledgements and stored settings. Complete files also include alerts, market history and projections. See the [accepted identity direction](decisions/006-uuid.md) and [Local and Sync boundary](decisions/005-local-sync.md).

## React rendering

Widgets in `src/frontend/src/ui` return JSX and pass callbacks to controls. React escapes user text. The icon registry bundles Lucide components. The desktop script policy no longer needs inline actions. Each active dialog has its own React host so a confirmation can restore its parent form with the original input values, focus and scroll position. The chart and gesture controllers measure the DOM after rendering. Panel updates use React state to avoid rebuilding adjacent controls.

## Remaining migration work

- Extend strict null and implicit parameter checks from the core, icons and rendering helpers to the remaining UI modules. Move remaining direct DOM event bindings into component lifecycles as the controllers evolve.
- Test interactive workflows beyond the automated desktop launch checks. Mobile needs its own local storage and runtime strategy. The Python executable is desktop-only.
- Keep a backup of private data. Test a copy against historical balances before adopting an alpha build.

## Local storage relationships

- `accounts` stores ownership, name, portfolio mode, account type and bank. Portfolios can hold multiple securities and cash balances. A single-balance account has one holding. `holdings.account_id` enforces the relationship. The application enables SQLite foreign keys on every backend connection.
- Existing transaction, goal and task references point to `holdings.id`. The transaction column keeps its public name `ledger_item_id`. The ledger API still supplies portfolio IDs in its response attributes. Dashboard tags encode local keys. [Reuse and account changes](IDENTITY_EVIDENCE.md) can invalidate goal links, buckets and settings.
- `goals` stores the target, nullable tracking document and optimistic revision. An unconfigured goal uses the existing metric or holding fallback. Constellations remain separate.
- `users` identifies the local owner. `user_settings` stores display preferences and annotations. Scheduled tasks and alerts support background jobs and notification history.
- Existing holding identities retain their IDs and revisions. Merged tracking rows retain deletion markers in `lumen_records` so future transfers cannot recreate obsolete rows. Portable snapshots use version 2 and accept version 1 on restore.

### Tasks

The React Tasks page, Overview and notification panel use the same dashboard snapshot.
Account reviews derive from the last check and reminder interval. Open statements use
the existing linked-payment replay. Neither generates extra database rows.
Recording a financial action always uses the normal transaction form.

The client computes the next occurrence and seven-day totals in `src/frontend/src/core/tasks.ts`.
A `save_task` dashboard command commits a completed or skipped occurrence and its
successor in one transaction. The original calendar day survives shorter months.
The same dashboard transport handles `delete_task` and reads in Docker and Tauri.
Task dates are calendar dates stored at midnight in the existing due-date column.
The legacy scheduler advances only rows without task details. Editing or completing
an older task in the dashboard adopts the new occurrence model. Snapshot restore
accepts older rows without details and translates source and destination account keys.

## Standalone snapshot reader

[Phase 3A](../src/lumen-core/src/lib.rs) implements the first isolated part of [ADR 001](decisions/001-core.md). Python remains the only live backend. No shell dependency, command, server, scheduler, application startup or writer calls the crate. Its own [manifest](../src/lumen-core/Cargo.toml) and [lock](../src/lumen-core/Cargo.lock) leave Tauri resolution alone. `rusqlite` bundles SQLite through libsqlite3-sys so tests use the locked C source without a system SQLite installation. This requires a target C compiler and linker, adds build cost and requires deliberate SQLite updates. Verify native linking and any other SQLite users before integration. The build script uses JSON and SHA-256 to verify shared migration assets. JSON diagnostics and temporary file helpers remain test-only.

[read_snapshot](../src/lumen-core/src/storage.rs) takes an explicit path to a closed, isolated, schema-1 synthetic file. The caller must exclude writers and aliases throughout. The reader checks for a regular file, rejects final symlinks and on Unix multiple hard links, and refuses -wal, -shm, -journal or non-rollback header modes before SQLite opens. Even a clean WAL-mode file is unsupported. Never strip sidecars to make a file qualify. There is no live-profile reservation, filesystem race protection or recovery. Use only disposable test directories.

A private read-only connection sets query-only mode, disables trusted schema and uses a deferred read transaction with zero busy timeout. [ReadError](../src/lumen-core/src/error.rs) distinguishes missing, busy/locked, unversioned (requires Python migration), incompatible schema, unsupported snapshot, malformed input and storage failure. Display only the fixed message. Underlying causes can contain private diagnostics. A failed read returns no model.

The [model](../src/lumen-core/src/model.rs) checks the tables and named columns it uses, owner 1, parent references, single-account membership, transaction types, dates, decimal text syntax, pair membership and live tracking coverage in both directions. Empty pre-owner snapshots are valid. It checks global record ID uniqueness and preserves repeated tombstones. Financial amounts, embedded references, other domains, full catalog recognition and database integrity remain outside this check. Only Python owns [startup and migration](MIGRATIONS.md). Rust tests create scratch inputs from the existing SQL. The [Phase 3B.1 planner](MIGRATIONS.md#read-only-planning-in-phase-3b1) shares the protected read transaction and checks the full catalog separately. Reference SQL runs only in private memory. The library never writes to a snapshot.

[Clock](../src/lumen-core/src/clock.rs) exposes a UTC instant through SystemClock or FixedClock. Its financial day uses compiled America/New_York rules from chrono-tz, independent of the host zone. Refresh that data deliberately with dependency updates. Stored ledger dates stay calendar dates. Reading historical rows needs no current clock. See the [comparison protocol](REFERENCE.md#phase-3a-snapshot-comparison).
