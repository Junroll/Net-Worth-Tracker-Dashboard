# Lumen architecture

## From an entry to the dashboard

1. React forms send ledger entries and transactions through the shared Axios client in `src/frontend/src/shared/lib/api.js`. Account groups are currently represented by an account ID inside ledger attributes.
2. FastAPI validates input and stores ledger items and their transactions in SQLite via SQLAlchemy. Trade quantity represents shares or coins. For cash entries it represents the amount. Current stored totals are snapshots. Some older records contain only snapshots.
3. The portfolio service in `src/backend/app/services/portfolio.py` groups signed transaction quantities by ledger ID and reads the latest prices in batches, separately for equities and crypto. The timestamp and then row ID break price ties. Prices are shared by ticker within each market. Positions belong to the user.
4. The portfolio endpoint returns items, asset and liability totals, net worth and asset distribution in one response. The distribution route remains available for older clients. The ledger list and goal progress use the same valuation logic. Goal alerts consume the goal results.
5. Normal portfolio reads leave stored values alone. Explicit ledger sync and historical price backfills use the reconciliation function to update tracked balances. Manual values such as a car or loan survive sync. An actual zero after a sale or withdrawal overrides a stale snapshot. An absent transaction history retains the stored cash balance or recorded quantity.
6. The dashboard and holdings pages consume the summary. The Holdings chart uses `/api/market/portfolio-history`. The history service replays movements in date and ID order and carries forward the latest known prices. A manual snapshot contributes from its purchase or creation day. Earlier changes to that value cannot be reconstructed without records. Projections run locally in Analytics.

## Transaction rules

- The transactions service writes an initial position or later trade and its optional linked cash movement in one database transaction. A shared link ID allows either side to be reversed. External trades affect only the investment.
- The books service uses weighted-average cost for performance reporting. A sale releases proportional basis and realizes the difference between proceeds and that basis. This calculation does not identify tax lots.
- Transaction quantities and prices use decimal arithmetic and SQLite text storage. Linked cash movements round to cents. Quotes, cached ledger values and numeric API output still use floating point.
- Financial dates use the New York calendar. Intraday totals use the day's position at every price point because execution times are unknown. Daily history combines activity and the last available quote for each day with updates.
- Before startup jobs, the SQLite migration backs up legacy transactions and normalizes written dates. See [local data and recovery](README.md#local-data).

## Background jobs and preferences

The FastAPI lifespan initializes tables, performs conditional seeding, starts a background price backfill and schedules a five-minute heartbeat for market updates, alert checks and recurring tasks. Run one scheduler per database. Tests bypass the lifespan and substitute an in-memory session.

The settings API accepts duplicate-entry preferences, balance threshold, cooldown and evaluation mode. The scheduler owns its last evaluation date. The frontend reads saved preferences into a separate Lumen browser key and only carries forward supported fields. Existing unused database tables remain untouched.

## Development order

- Compare migrated balances and historical charts with a private local copy. Review ambiguous dates and missing opening positions. Extend decimal handling to remaining snapshots and quotes as needed.
- Iterate on the visual design and migrate new components to TypeScript. The current dashboard uses a temporary fixed layout.
- Evaluate PostgreSQL and hosting after verifying data parity. Require authentication and per-user access controls before remote use. Keep prices separate from private transactions.
- Explore imports, automatic synchronization, cash flow and distribution options after the manual workflow is stable.
