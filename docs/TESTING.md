# Regression checks

Run from the repository root with Python 3.12 or later, uv and Node 24.

```sh
(cd src/backend && uv run --locked python -m pytest)
(cd src/frontend && npm ci && npm test && npm run build)
```

Backend tests use synthetic rows, in-memory SQLite and temporary SQLite files. They exercise API reads, cash deposits and reversals, goal progress, notification deduplication, preference filtering, recurring tasks, market price selection, user scoping, zero balances and manual asset preservation. A query-count test checks that another 50 holdings do not require another 50 price queries. Market providers and scheduled jobs do not run during these tests.

The frontend tests run direct TypeScript calculations and isolated controller fixtures. The production build checks the TypeScript entry points and bundles the module graph. A real browser check is necessary to catch module initialization and DOM integration errors.

## Browser smoke test

Use an isolated empty database. Open each primary page, then open Constellations from Goals. Create a checking account with a 1,200 opening balance, deposit 17.50 and reload. Confirm that the overview shows 1,217.50, switch the allocation grouping and check account history. Open the Constellations guide and milestone editor, then reset the Bubbles layout. Check for errors and horizontal overflow at a 390px viewport.

Verify a fractional purchase funded from checking. Check that cash decreases by the rounded trade cost, both histories show the same date and reversing either entry restores both balances. Repeat with external funding and verify cash stays unchanged. For a legacy copy, compare quantities and dates before and after startup and check that a second startup creates no additional migration backup.
