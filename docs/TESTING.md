# Regression checks

Run from the repository root with Python 3.12 or later, uv and Node 24.

```sh
(cd src/backend && uv run --locked python -m pytest)
(cd src/frontend && npm ci && npm test && npm run build)
```

Backend tests use synthetic rows, in-memory SQLite and temporary SQLite files. They exercise API reads, cash deposits and reversals, goal progress, notification deduplication, preference filtering, recurring tasks, market price selection, user scoping, zero balances and manual asset preservation. A query-count test checks that another 50 holdings do not require another 50 price queries. Tests use provider doubles and exercise scheduling without contacting live markets. Each HTTP request uses its own database session so failed writes cannot affect subsequent requests.

The frontend tests run direct TypeScript calculations and isolated controller fixtures. The production build runs strict TypeScript checks on the core and shared rendering helpers, checks the full app with relaxed null and implicit parameter checks, and bundles the module graph. A real browser check is necessary to catch module initialization and DOM integration errors.

Both suites read `tests/ledger-replay.json` at the repository root. For a change to a trade rule, add a case to that file and run both suites. Each trade lists the side, units, price and expected cash settlement in order. The expected position keeps the unrounded basis.

## Browser smoke test

Use an isolated empty database. Open each primary page, then open Constellations from Goals. Create a checking account with a 1,200 opening balance, deposit 17.50 and reload. Confirm that the overview shows 1,217.50, switch the allocation grouping and check account history. Create a bucket and change its history range. Check that Back from a delete confirmation preserves an unsaved account name. Create a linked goal and verify only selected links are checked. Open the Constellations guide and milestone editor. Load `#Bubbles` and confirm that the address changes to `#Overview` with no view switcher. Check for errors and horizontal overflow at a 390px viewport.

Verify a fractional purchase funded from checking. Check that cash decreases by the rounded trade cost, both histories show the same date and reversing either entry restores both balances. Repeat with external funding and verify cash stays unchanged.

## Workflow checks

Run `python3 .github/test_desktop.py` and `actionlint .github/workflows/*.yml` from the root, then `npm run desktop:check` from the frontend. CI runs the regressions, TypeScript, Vite and native tests on pushes and pull requests to main and lumen-dev. Installer jobs repeat platform tests and exercise the frozen service. Use the Lab marker or dispatch for end-to-end tests. Never dispatch Publish Lumen as a smoke test.

## Desktop packaging

Run `npm run desktop:build` on lumen-dev or `npm run desktop:build -- production` on main from `src/frontend` on the target OS. The binary checks send newline-delimited dashboard requests through the same pipes as the Rust shell. They verify an empty ledger, a Unicode savings account, the opening deposit, route restrictions, shutdown and restart in a temporary directory. No portfolio symbols or credentials are needed.

CI sets `LUMEN_VERIFY_DESKTOP=1` to start the packaged shell with a temporary application directory. The test requires a database file and an explicit exit code after the webview receives dashboard data and renders the navigation and overview. On Linux, run the launch test under a display or Xvfb. On macOS, the build verifies the DMG, mounts it read-only, copies the application out, detaches the image and checks both the bundled service and the complete signature. The macOS package script preserves the PyInstaller service signature and signs the outer app separately. It compares the extracted service byte for byte against the tested binary, checks signing flags and launches the app without developer Python environment variables. This check cannot simulate Gatekeeper policy on a quarantined download.

The Docker job builds both images with dummy cache files, checks for leaks, starts Compose, requests the dashboard through Vite, runs the web tests and build, and checks the frontend mounts.

For an interactive check, launch the packaged application with Docker stopped in a clean test profile. Add a cash account, restart, confirm its balance and exit. Check that the local service exits with the window. Check both browser and desktop storage independently before distributing a release.

## Desktop ledger migration in 3.5.5

- Check the packaged ledger upgrade from `networth-dev.db` to `lumen.db`. Verify a clean install, an upgrade with existing balances and uncheckpointed SQLite writes, and a second launch. Preserve existing data if both filenames exist. The installer smoke test checks the new path.

## Phase 0A acceptance

- Use [the edition guide](DEVELOPMENT.md). Check Lab branding in the menu, window title, About, Dock, icon, Start menu and Linux launcher. Confirm the build SHA. Inspect package versions and check a second build upgrades the first.
- Automated coverage checks both native configurations, the absence of Lab updater calls in the web bundle, installer identity, profile mismatches, legacy files, rotation with a shared destination, credential namespaces, portable restores and the permanent production feed. CI runs `cargo test` for both editions. Packaging inspects the extracted payload and launches it twice.
- On clean hardware, install both editions side by side, use different preferences, run both together, create a synthetic entry in each, restart and verify isolation. Check protected rotation with a real vault and password-protected manual restore in Lab. Inspect network activity at launch and the 24-hour boundary. Only production should request latest.json. Replace Lab, verify retention, uninstall it and verify production is intact.
- CI does not exercise installer dialogs, quarantine policy, uninstallers, the real vault or live publication. Use disposable profiles. Never put a real ledger in a test fixture.
