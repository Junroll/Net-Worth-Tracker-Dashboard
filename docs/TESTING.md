# Regression checks

Run from the repository root with Python 3.12 or later, uv and a current Node release supported by Vite.

```sh
(cd src/backend && uv run --locked python -m pytest)
(cd src/frontend && npm ci && npm run lint && npm run build)
```

Backend tests use synthetic rows, in-memory SQLite and temporary SQLite files. They exercise API reads, cash deposits and reversals, goal progress, notification deduplication, preference filtering, recurring tasks, market price selection, user scoping, zero balances and manual asset preservation. A query-count test checks that another 50 holdings do not require another 50 price queries. Market providers and scheduled jobs do not run during these tests.

The frontend commands check static rules and production compilation. Historical test examples under the repository-level `tests/frontend` directory have no configured runner. They are separate from the active backend suite.

## Browser smoke test

Use synthetic data. Visit the dashboard, holdings, equities, crypto, analytics, goals, tasks, settings and alert preferences. Check for failed requests and uncaught exceptions. Confirm that the dashboard loads totals and distribution from one portfolio response. Open Add Line Item, verify account options, then change an alert preference and reload. Compare net worth with assets minus liabilities. Charts require price history to show meaningful market movement.

Verify a fractional purchase funded from checking. Check that cash decreases by the rounded trade cost, both histories show the same date and reversing either entry restores both balances. Repeat with external funding and verify cash stays unchanged. For a legacy copy, compare quantities and dates before and after startup and check that a second startup creates no additional migration backup.
