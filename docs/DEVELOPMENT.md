# Desktop development

Use `lumen-dev` for migration work and `main` for stable Lumen and authorized public releases. Keep the workflow definitions synchronized. The default branch registers both manual entry points. Version edits, merges and regular commits never publish.

## Local development on lumen-dev

Install Node 24, Python 3.12, uv, stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). Use native tools matching the host architecture. Windows verification needs 7-Zip on PATH and Debian needs dpkg-deb. Run `npm ci` in `src/frontend`.

| Command | Result |
| --- | --- |
| `npm run desktop:dev` | Run Lab with Vite and the frozen service. Stop other servers using port 5173 first. |
| `npm run desktop:build` | Package and inspect Lab on this host. |
| `npm run desktop:check` | Exercise configuration and native tests for both editions. |
| `npm run desktop:build -- production` | Build a local production installer. Launching it normally accesses the production ledger. Use main for actual releases. |
| `npm run desktop:dev -- production` | Explicit production-profile launch. Use only in a disposable OS account. |

The wrappers keep the web bundle, native executable, artwork, installer and PyInstaller hook consistent. Bare native builds without a selection fail. Docker uses its existing browser and database. A local production build needs the original public variable to check for updates. Find verified installers under `src-tauri/target/<lab or production>/installers`. Set `LUMEN_VERIFY_DESKTOP=1` for the two-launch smoke test using a temporary ledger. Use Xvfb or a real display on Linux.

## Editions

| Surface | Lumen | Lumen Lab |
| --- | --- | --- |
| Product and macOS bundle | Lumen.app | Lumen Lab.app |
| Identifier | app.lumen.local | app.lumen.lab |
| Executable | lumen | lumen-lab |
| Windows NSIS product and current-user directory | Lumen | Lumen Lab |
| Debian package, binary and runtime | lumen, /usr/bin/lumen, /usr/lib/lumen/ledger | lumen-lab, /usr/bin/lumen-lab, /usr/lib/lumen-lab/ledger |
| Linux launcher | Lumen.desktop | Lumen Lab.desktop |
| Backup service | app.lumen.local.backups | app.lumen.lab.backups |
| Updates | Signed production updates | Manual Actions downloads |

NSIS uses the product name for the default install path and uninstall registry entry. The executable name controls process checks. No MSI upgrade code, shared instance lock, protocol handler or file association is in use. macOS uses the bundle identifier and a separate WebKit profile on supported systems. Windows and Linux Lab web storage lives under its profile. The service logs to stderr.

Tauri resolves the OS local application data root and appends the identifier. For Lab the ledger is at `~/Library/Application Support/app.lumen.lab/lumen.db` on macOS, `%LOCALAPPDATA%\app.lumen.lab\lumen.db` on Windows and `$XDG_DATA_HOME/app.lumen.lab/lumen.db` on Linux (normally `~/.local/share/app.lumen.lab/lumen.db`). Substitute `app.lumen.local` for production. Keep both profiles private. Each owns WAL, SHM, automatic.json, the export directory preference, .lumen-recovery, maintenance state and market data. Lab stages temporary work in its profile. Only production migrates legacy networth-dev.db. An empty Lab opens onboarding.

## Test a production export safely

1. In production, export a new standard or complete .lumen file. Use password protection as desired. Keep the original safe.
2. Open the teal Lumen Lab and check **Development build** in Settings → About. Restore via onboarding or Data & Storage → Import. Review the preview, enter the password as needed and type RESTORE only to replace the Lab ledger.
3. Check balances and display preferences. Restore starts a new local rotation. Scheduling, history, destinations and vault references stay with their edition. Choose a dedicated Lab folder and password if enabling automation. Lab uses separate filenames and never prunes production history, even in a shared destination. Save As can still replace a file you explicitly select. Local recovery files and temporary data are unencrypted.
4. Quit Lab before replacing it. Install the newer Lab in the same location and retain its data directory. Verify the same ledger reopens.

## Get an installer

Push a head commit with `[build lab]` in its subject or select **Build Lumen Lab** in Actions. Manual dispatch from main still pins lumen-dev and lets you choose one platform or all four. Download the installer under Artifacts within 30 days. About shows the application version with -dev, the run number or Local build, commit and build time. The installer version uses UTC year, day-of-year × 100 plus hour, and seconds within the hour. This orders builds independently of source version changes. Use a correct clock. Rerunning one failed platform reuses the original selection timestamp.

See [release gates and production environment](UPDATES.md) and the [acceptance checklist](TESTING.md).
