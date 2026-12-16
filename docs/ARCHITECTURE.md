# Lumen architecture

## From an entry to the dashboard

1. React forms send ledger entries and transactions through the shared Axios client in `src/frontend/src/shared/lib/api.js`. Account groups are currently represented by an account ID inside ledger attributes.
2. FastAPI validates input and stores ledger items and their transactions in SQLite via SQLAlchemy. Trade quantity represents shares or coins. For cash entries it represents the amount. Current stored totals are snapshots. Some older records contain only snapshots.
3. The portfolio service in `src/backend/app/services/portfolio.py` groups signed transaction quantities by ledger ID and reads the latest prices in batches, separately for equities and crypto. The timestamp and then row ID break price ties. Prices are shared by ticker within each market. Positions belong to the user.
4. The portfolio endpoint returns items, asset and liability totals, net worth and asset distribution in one response. The distribution route remains available for older clients. The ledger list and goal progress use the same valuation logic. Goal alerts consume the goal results.
5. Normal portfolio reads leave stored values alone. Explicit ledger sync and historical price backfills use the reconciliation function to update tracked balances. Manual values such as a car or loan survive sync. An actual zero after a sale or withdrawal overrides a stale snapshot. An absent transaction history retains the stored cash balance or recorded quantity.
6. The dashboard and holdings pages consume the summary. Historical equity, crypto and cash charts still use separate time series endpoints. Holdings combines these with estimates for other assets and liabilities. Projections run locally in the analytics page.

## Background jobs and preferences

The FastAPI lifespan initializes tables, performs conditional seeding, starts a background price backfill and schedules a five-minute heartbeat for market updates, alert checks and recurring tasks. Run one scheduler per database. Tests bypass the lifespan and substitute an in-memory session.

The settings API accepts duplicate-entry preferences, balance threshold, cooldown and evaluation mode. The scheduler owns its last evaluation date. The frontend reads saved preferences into a separate Lumen browser key and only carries forward supported fields. Existing unused database tables remain untouched.

## Development order

- Consolidate transaction writes and historical valuation. Add explicit funding links, transaction categories, cost basis handling for partial sales and fixed precision storage. The current database still uses floating-point columns.
- Add a versioned, reversible migration for transaction dates. Back up first, preserve ambiguous records for review, compare quantities and balances, then use daily closing positions while keeping timestamps for quotes.
- Iterate on the visual design and migrate new components to TypeScript. The current dashboard uses a temporary fixed layout.
- Evaluate PostgreSQL and hosting after verifying data parity. Require authentication and per-user access controls before remote use. Keep prices separate from private transactions.
- Explore imports, automatic synchronization, cash flow and distribution options after the manual workflow is stable.
