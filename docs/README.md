# Lumen

Lumen is a single-user wealth tracker for cash, investments, other assets and debt. The dashboard combines current balances with allocation, market history and financial goals. Select Portfolio or Bubbles in the profile menu. Pin the switcher only if you want both buttons in the header.

## Run the development branch

Stop any running instance before switching branches. From the repository root on `lumen-dev`, run

```sh
docker compose up --build
```

Open [the dashboard](http://localhost:5173) or [the API documentation](http://localhost:8000/docs). The Vite server proxies /api to FastAPI using LUMEN_API. Local browser access defaults to port 5173.

## Desktop alpha

Use Node 24, Python 3.12, uv, Rust and the Tauri 2 build prerequisites for the host OS. From `src/frontend`, run `npm ci` then `npm run tauri dev` or `npm run tauri build`. The build creates icons from the existing Lumen mark and freezes the local Python service on the host. The desktop process uses a private pipe and starts in the application local data directory. Its database is separate from the Docker development file. This target is experimental. Browser development remains available without Rust.

After pulling the frontend dependency changes, recreate any stale frontend node_modules volume or run `docker compose run --rm --no-deps frontend npm ci` before starting an existing stack.

## Local data

Docker mounts `src/backend` at `/app`. The development backend opens `networth-dev.db` in its working directory. The original dashboard uses `networth.db`. Git ignores both files. Stop the old stack before checking out another branch to avoid live reloads against the wrong code.

An empty development database starts with no holdings. Existing entries are retained, including any examples created by earlier versions. The market scheduler can update prices and balances. To test existing records, start with a consistent SQLite backup named `src/backend/networth-dev.db` while the stack is stopped. Keep the original and a separate backup outside this workflow.

On first startup with a legacy transaction table, Lumen saves and verifies a backup under `src/backend/.lumen-backups/before-v1-*.db` before upgrading the development copy. The migration preserves each stored calendar day, removes transaction times and keeps quote timestamps. It cannot infer a different intended day from an already incorrect date. If validation fails, startup stops and the conversion rolls back.

For recovery, stop the stack with `docker compose down`. Move the development database and any matching SQLite sidecars aside together. Copy the verified backup to `src/backend/networth-dev.db`. Use the previous development revision (`1249732`) to inspect it without upgrading again. Keep backups private. The original `590-wip` dashboard continues to use its own file.

The API assumes a single local user. Keep it on a trusted machine. The current setup has no sign-in or user isolation suitable for public hosting.

- [Architecture and roadmap](ARCHITECTURE.md)
- [Regression checks](TESTING.md)
- [Changes](CHANGELOG.md)
