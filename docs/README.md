# Lumen

Lumen is a single-user wealth tracker for cash, investments, other assets and debt. The dashboard combines current balances with allocation, market history and financial goals. Select the Lumen logo to return to Overview.

## Contributor starting point

Read the [working guide](../AGENTS.md) and [migration status](MIGRATION_STATUS.md) before editing. Use [desktop development](DEVELOPMENT.md) for Lab, [architecture decisions](decisions/README.md) for rationale and [SQLite upgrades](MIGRATIONS.md) for data safety. See [distribution](UPDATES.md) for release procedures.

## Run the development branch

Stop any running instance before switching branches. From the repository root on `lumen-dev`, run

```sh
docker compose up --build
```

Compose waits for the backend health check before starting Vite. Docker installs Linux dependencies inside each image. The frontend mounts the web source, public assets, Vite configuration and tests. Rebuild after changing dependency manifests. The backend keeps the development database in the same bind mount and its Python environment in `/opt/lumen-venv`. The build contexts exclude desktop artifacts, host environments and caches. Existing Docker caches and unused volumes remain on the host.

Open [the dashboard](http://localhost:5173) or [the API documentation](http://localhost:8000/docs). The Vite server proxies /api to FastAPI using LUMEN_API. Local browser access defaults to port 5173.

## Desktop builds

Use [Lumen Lab](DEVELOPMENT.md) for isolated development. From `src/frontend` on `lumen-dev`, run `npm ci` and then `npm run desktop:dev` or `npm run desktop:build`. Both default to Lab. To build a production installer on either branch, explicitly run `npm run desktop:build -- production`. The desktop service uses a private pipe. Docker remains a separate browser environment.

[Build Lumen Lab](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/actions/workflows/lab.yml) provides development installers. Production [updates](UPDATES.md) require explicit approval from main. Mac installers are ad-hoc signed and unnotarized. Keep Gatekeeper enabled. If a download is blocked, build locally from a trusted checkout.

## Local data

Docker mounts `src/backend` at `/app`. The development backend opens `networth-dev.db` in its working directory. Keep the API on a trusted machine. It assumes one local user. An empty database starts with no holdings.

On first launch with an empty ledger, choose Start fresh, Restore a backup or Skip setup. Setup completion is remembered on this device. Existing ledgers open normally. To replay the nine-step tour, choose Take a tour in Profile or Settings → About. Confirming Delete all data in the Danger Zone clears setup completion and returns to Welcome.

Support Lumen is optional. Open it from Profile, Settings → About or the footer. Continue to Stripe opens a hosted checkout in your browser. Lumen sends no ledger data, loads no Stripe scripts and needs no payment credentials. For forks, replace the public payment link in `src/frontend/src/core/support-url.txt` before distributing a build.

Open Profile → Settings to preview regional formats, set the landing page, limit motion or hide the dashboard on startup. Select Save changes to store these preferences in local storage for this browser or desktop webview. They are separate from the ledger and its snapshots. The privacy screen prevents accidental viewing and requires no password.

### Currencies and account types

Select a display currency in Settings and save to change how Lumen reports totals. Each cash, debt or asset account keeps the currency chosen at creation. Legacy accounts, investment and crypto portfolios, and goal targets are stored in USD. Goals and Constellations display amounts in your selected currency. Enter transactions in the account currency. For transfers between currencies, check the suggested amount against the amount actually received and adjust it before saving. Later rate changes leave both recorded amounts intact.

In **North Star**, choose a month and link an income schedule or enter income manually. Allocate fixed amounts or percentages of planned income. Turn on spending tracking to enter category totals by hand. Save a template to reuse the plan. Each budget retains its original currency when the display currency changes. Past months use month-end rates, while current and future months use the latest available rates.

Lumen requests daily reference rates from [Frankfurter](https://frankfurter.dev/) using currency codes and date ranges. Requests omit balances and transaction amounts. Lumen stores rates in SQLite and includes them in portable snapshots. It uses the latest available rate on or before the valuation date, up to seven days earlier. Without a suitable rate, converted figures are unavailable. Historical reports use the rate for each valuation date and may differ from the rate your bank applied.

Lumen 3.2.0 groups IRA and 401(k) portfolios under Retirement and 529 plans under Education. It preserves account names, holdings and history. Institution suggestions come from saved accounts, including archived accounts. Enter a new name or leave the field blank.

On lumen-dev, [SQLite upgrades](MIGRATIONS.md) recognize documented tracked layouts, save a private recovery copy under `.lumen-upgrades` and apply version 1 once. Close other writers and database editors. If opening fails, preserve the profile and all sidecars. Follow [recovery instructions](MIGRATIONS.md#backup-and-recovery). Pre-normalization files need the historical alpha.5 bridge at `cdc173b` on an isolated copy. Check the resulting layout and data before proceeding. If that layout differs from the supported catalogs, use a compatible prior reader and a validated export in isolation. Keep the original intact.

### Historical balances in 3.4.3

Lumen Local builds daily balances through yesterday in the background. Today's balance stays live. A dated edit queues recalculation, and a complete check runs every six calendar months even when no edits are pending. Settings → About shows the last successful check and the next due date. If required market or currency history is unavailable, Lumen keeps the previous complete results visible and retries.

The 1D chart uses five-minute prices, and 1W uses hourly closes with daily fallback. The longer charts use daily observations through one year, weekly points for five years, and month ends for fifteen years. The last point shows the current value. The application keeps five days of five-minute prices and thirty days of hourly prices, with extra retention when a daily close is missing. Daily prices and exchange rates do not expire.

On first launch, Lumen infers missing account classifications from holdings and recognizable portfolio names. Review unusual names, especially for retirement or education portfolios. The migration preserves existing names and transaction records.

### Data & Storage in 3.5.2

Open Profile → Settings → Data & Storage. The size breakdown uses SQLite pages, including indexes. SQLite builds without dbstat show totals and row counts only. Export a complete backup before maintenance if you want a copy of every price.

- Standard exports include the portable ledger, goals, tasks, constellations, North Star budgets and templates, saved display preferences and dated currency rates. Restore downloads market history in the background.
- Complete backups also include stored prices, alerts and historical projections. These support offline use. Both modes exclude login credentials. Files end in `.lumen`. Version 2 streams gzip-compressed JSON records in table order. Version 1 files remain readable with their original 256 MiB uncompressed limit. Use 3.5.2 or newer to open new exports.
- Version 2 has no fixed total archive size limit. Individual records are limited to 16 MiB. Imports check storage, record boundaries, table definitions, row counts, expansion, links and integrity. Leave room for staging, the recovery copy and SQLite's transaction journal. Cancel before the final commit to leave the current ledger unchanged.
- Optional password protection uses Web Crypto AES-256-GCM with a fresh salt and nonce prefix per file. Version 2 authenticates each 512 KiB frame with its index and final-frame flag. The key is derived using PBKDF2-HMAC-SHA256 with 600,000 iterations. Save the password separately. There is no password recovery.
- Import only your own trusted backups. Preview the record counts, then type RESTORE to replace the ledger. Before replacement, SQLite creates an unencrypted recovery database in `.lumen-recovery` beside the ledger. To undo a restore, use Import → Restore from and select the dated local copy. These copies contain the local database and preferences. Keep this folder private. Export passwords protect the finished file only. Local processing uses unencrypted temporary files. Desktop exports use Save As and remember the last selected directory.

### Automatic desktop backups

Enable automatic backups in step two of setup (Make it yours) or in Settings → Data & Storage. Choose a folder, ideally on another drive. The default is a daily standard snapshot with three retained copies. Choose hourly, six-hour, twelve-hour, daily or weekly checks, up to ten copies, and optional complete snapshots. Back up now forces a fresh copy. The desktop service checks after startup refresh and while Lumen is running. Unchanged exports are skipped. Errors appear in the app and Settings.

Optional password protection uses the system credential store for unattended saves. Keep the password separately for restores. A locked or unavailable store prevents protected saves. Changing the password affects future snapshots only. Automatic files use the same .lumen format as manual exports. Restore through Backup history or Import. Each restore starts a separate rotation. Delete all data disables scheduling and leaves saved files intact. Older histories can be deleted individually. Manual exports are outside rotation.

A failed verification or corrected balances pause automatic replacement. Review the corrections and run Verify again to resume. The desktop app also keeps private, unencrypted SQLite recovery copies before deleting an account, optimizing or restoring. These stay in .lumen-recovery beside the ledger, outside automatic retention. Import → Restore from lists these copies. Manage their disk usage separately.
- Optimize runs locally. It removes duplicate legacy prices, removes expired observations with matching daily coverage and compacts SQLite. Rebuild checks batches of up to eight symbols per interval, updates validated quotes, retains older history and runs a full balance check. Market refreshes wait during maintenance. Keep the app open until the job finishes.
- Danger Zone can reset preferences or erase local records after typing DELETE. Erasure does not remove previously saved exports or recovery files. Manage those separately.

## Further reading

- [Current architecture](ARCHITECTURE.md)
- [3.12–4.1 migration roadmap](ROADMAP.md)
- [Regression checks](TESTING.md)
- [Changes](CHANGELOG.md)
