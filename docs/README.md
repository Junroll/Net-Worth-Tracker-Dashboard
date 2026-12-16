# Lumen

Lumen is a single-user wealth tracker for cash, investments, other assets and debt. The dashboard combines current balances with allocation, market history and financial goals. Analytics includes debt payoff and wealth projections. Tasks and alerts are available under Goals and Settings.

## Run the development branch

Stop any running instance before switching branches. From the repository root on `lumen-dev`, run

```sh
docker compose up --build
```

Open [the dashboard](http://localhost:5173) or [the API documentation](http://localhost:8000/docs). The frontend accepts a Vite environment variable named `VITE_API_URL` for the origin of the API. Local browser access defaults to port 5173.

## Local data

Docker mounts `src/backend` at `/app`. The development backend opens `networth-dev.db` in its working directory. The original dashboard uses `networth.db`. Git ignores both files. Stop the old stack before checking out another branch to avoid live reloads against the wrong code.

For a synthetic run, start with no development database. Startup creates tables and seeds example holdings if the demo user has no ledger items. The market scheduler can update prices and balances. To test existing records, start with a consistent SQLite backup named `src/backend/networth-dev.db` while the stack is stopped. Keep the original and a separate backup outside this workflow. No automatic conversion of historical dates or removal of legacy tables runs in this version.

The API assumes a single local user. Keep it on a trusted machine. The current setup has no sign-in or user isolation suitable for public hosting.

- [Architecture and roadmap](ARCHITECTURE.md)
- [Regression checks](TESTING.md)
- [Changes](CHANGELOG.md)
