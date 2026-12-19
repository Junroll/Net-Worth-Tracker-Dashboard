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

### Optional one-time cleanup after alpha.3

Close database browsers and stop any other process using this file. From the repository root, preview the changes first. The audit prints private account names, holding categories, tickers and counts locally.

```sh
docker compose down
git switch lumen-dev
git pull --ff-only origin lumen-dev
docker compose build backend
docker compose run --rm --no-deps backend uv run --locked python -m app.cleanup --audit
```

Review every proposed removal. Applying the plan drops extra tables (including legacy chat), columns, views, triggers and indexes outside the current schema, including custom objects. It also removes unsupported alert types and obsolete settings or orphaned annotations. Keep any custom data you want separately before proceeding. If the preview looks right, run

```sh
docker compose run --rm --no-deps backend uv run --locked python -m app.cleanup --apply
docker compose up --build
```

Cleanup never runs on startup. Before making changes the helper creates a verified private backup under `src/backend/.lumen-backups/before-cleanup-*.db`. It checks retained data against that backup and rolls back on validation failure. SQLite reuses freed pages, so file size can stay the same. To undo cleanup, stop all writers, move the database and its matching WAL, SHM or journal files aside together, copy the backup to `src/backend/networth-dev.db` and restart. Backups include removed personal data.

## Further reading

- [Architecture and roadmap](ARCHITECTURE.md)
- [Regression checks](TESTING.md)
- [Changes](CHANGELOG.md)
