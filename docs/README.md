# Lumen

Lumen is a single-user wealth tracker for cash, investments, other assets and debt. The dashboard combines current balances with allocation, market history and financial goals. Select the Lumen logo to return to Overview.

## Run the development branch

Stop any running instance before switching branches. From the repository root on `lumen-dev`, run

```sh
docker compose up --build
```

Open [the dashboard](http://localhost:5173) or [the API documentation](http://localhost:8000/docs). The Vite server proxies /api to FastAPI using LUMEN_API. Local browser access defaults to port 5173.

## Desktop alpha

Use Node 24, Python 3.12, uv, Rust and the Tauri 2 build prerequisites for the host OS. From `src/frontend`, run `npm ci` then `npm run tauri dev` or `npm run tauri build`. The build creates icons from the existing Lumen mark and freezes the local Python service on the host. The desktop process uses a private pipe and starts in the application local data directory. Its database is separate from the Docker development file. This target is experimental. Browser development remains available without Rust.

When upgrading from alpha.1, use `docker compose up --build --renew-anon-volumes` to refresh the anonymous frontend dependencies volume. The development database uses a separate bind mount.

## Local data

Docker mounts `src/backend` at `/app`. The development backend opens `networth-dev.db` in its working directory. The original dashboard uses `networth.db`. Git ignores both files. Stop the old stack before checking out another branch to avoid live reloads against the wrong code.

An empty development database starts with no holdings. Existing entries are retained, including any examples created by earlier versions. The market scheduler can update prices and balances. To test existing records, start with a consistent SQLite backup named `src/backend/networth-dev.db` while the stack is stopped. Keep the original and a separate backup outside this workflow.

On first startup with a legacy transaction table, Lumen saves and verifies a backup under `src/backend/.lumen-backups/before-v1-*.db` before upgrading the development copy. The migration preserves each stored calendar day, removes transaction times and keeps quote timestamps. It cannot infer a different intended day from an already incorrect date. If validation fails, startup stops and the conversion rolls back.

For recovery, stop the stack with `docker compose down`. Move the development database and any matching SQLite sidecars aside together. Copy the verified backup to `src/backend/networth-dev.db`. Use the previous development revision (`1249732`) to inspect it without upgrading again. Keep backups private. The original `590-wip` dashboard continues to use its own file.

The API assumes a single local user. Keep it on a trusted machine. The current setup has no sign-in or user isolation suitable for public hosting.

### Upgrade from alpha.4 to alpha.5

Close any database editor. From the repository root on the development branch run

```sh
docker compose down
git switch lumen-dev
git pull --ff-only origin lumen-dev
docker compose up --build
```

The backend upgrades the mounted database automatically before starting market jobs. The previous one-time cleanup command has been retired. The upgrade leaves unrelated tables alone. A database already cleaned with alpha.4 should now have 13 application tables. Expect one account per former standalone balance in addition to the existing portfolios. Every holding has an account. Each goal includes its own optional tracking settings.

Before converting the ledger, the backend creates and verifies a private SQLite backup at `src/backend/.lumen-backups/before-alpha5-*.db`. Keep this backup. The migration compares financial records, settings, account membership, price history, goal links and tracking identities against that copy. Validation failure stops startup and rolls the normalization transaction back. Later starts detect the converted schema and skip the conversion.

To return to alpha.4, stop all writers and set aside the current database plus any matching WAL, SHM or journal files together. Switch to the alpha.4 revision `74e31e8` while the stack is stopped. Copy the verified pre-alpha.5 backup to `src/backend/networth-dev.db` and rebuild. Opening the upgraded database in an older backend can create conflicting tables. The backup predates any changes made after the upgrade.

## Further reading

- [Architecture and roadmap](ARCHITECTURE.md)
- [Regression checks](TESTING.md)
- [Changes](CHANGELOG.md)
