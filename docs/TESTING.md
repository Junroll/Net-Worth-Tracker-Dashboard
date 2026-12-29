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

- Check the packaged ledger upgrade from `networth-dev.db` to `lumen.db`. Verify a clean install, an upgrade with existing balances and uncheckpointed SQLite writes, and a second launch. Expect startup to stop and preserve both files if both filenames exist. The installer smoke test checks the new path.

## Phase 0A acceptance

- Use [the edition guide](DEVELOPMENT.md). Check Lab branding in the menu, window title, About, Dock, icon, Start menu and Linux launcher. Confirm the build SHA. Inspect package versions and check a second build upgrades the first.
- Automated coverage checks both native configurations, the absence of Lab updater calls in the web bundle, installer identity, profile mismatches, legacy files, rotation with a shared destination, credential namespaces, portable restores and the permanent production feed. CI runs `cargo test` for both editions. Packaging inspects the extracted payload and launches it twice.
- On clean hardware, install both editions side by side, use different preferences, run both together, create a synthetic entry in each, restart and verify isolation. Check protected rotation with a real vault and password-protected manual restore in Lab. Inspect network activity at launch and the 24-hour boundary. Only production should request latest.json. Replace Lab, verify retention, uninstall it and verify production is intact.
- CI does not exercise installer dialogs, quarantine policy, uninstallers, the real vault or live publication. Use disposable profiles. Never put a real ledger in a test fixture.

## Phase 1C recovery

Run from `src/backend` in a clean isolated checkout with a disposable home and no real profile. Use a full Git history for the pinned drill.

```sh
uv run --locked python -m pytest -W error
uv run --locked python tests/pinned_upgrades.py
```

[Migration tests](../src/backend/tests/test_migrations.py) use the [pre-version writer](../src/backend/tests/legacy_writer.py) and independently captured catalog digests. They exercise private backup verification, injected faults, simultaneous access, child-process exits, ordered replay, drift and repeat opens. [The historical drill](../src/backend/tests/pinned_upgrades.py) extracts only pinned app sources with git archive. It generates synthetic alpha.4 portable data and standard and complete archives from 3.5.0, 3.5.2 and de44c7a. It checks same-day ties, identities and two prior-code reopens from a verified image. No jobs, external requests or installed profiles are needed.

First-launch tests terminate a child before and during schema creation and immediately before and after publication. A clean process retries, followed by two more opens. Check one application ledger, one seed, no repeat migration, no early jobs and refusal to overwrite concurrent files. [File-backed dashboard tests](../src/backend/tests/test_unallocated.py) verify the 200 opening balance plus a 10 deposit to Unallocated, stable transaction identities, both archive modes, persisted version-zero and version-one rows, withdrawals, transfer sides, custom splits and rejected writes.

Local Linux x86-64 measurement used CPython 3.12.16, SQLite 3.55.0, WAL, 4 KiB pages, 175,000 daily equities and 75,000 daily crypto rows across 25 symbols per market plus a synthetic cash account. A 48,193,536-byte file took 3,996.46 ms to upgrade. Five same-process calls with new engines took 3.04, 2.04, 2.34, 2.07 and 1.70 ms. Only one verified copy was created. These timings exclude imports, UI and background work. No performance target or cold-device result follows from this sample.

When testing an authorized Lab installer, use disposable profiles on both Mac architectures, Windows x64 and Debian amd64. Check resource loading, an upgrade with committed WAL, lock contention, private permissions, offline cached dashboard, protected restore, preference and policy recovery, and two restarts. Verify production remains untouched. Do not trigger packaging as part of the local drill.

## Phase 2 reference contracts

Read the [inventory](RETIREMENT.md), [fixture protocol](REFERENCE.md#replaying-the-portable-case) and [writer blockers](REFERENCE.md#writer-blockers) together. Use a fresh full-history checkout, an empty backend working directory apart from tracked code and build tools, and a disposable home. The following example runs in a subshell from the root. Keep the temporary directory private and discard it after testing.

```sh
(
  set -e
  export HOME="$(mktemp -d)" TZ=UTC PYTHON_KEYRING_BACKEND=keyring.backends.fail.KeyringBackend
  export XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_DATA_HOME="$HOME/data"
  export TMPDIR="$HOME/tmp"
  mkdir -p "$TMPDIR"
  unset LUMEN_DESKTOP
  (cd src/backend && uv run --locked python -m pytest -W error &&
    uv run --locked python tests/pinned_upgrades.py &&
    uv run --locked ruff check tests/*reference*.py)
  (cd src/frontend && npm ci && npm test && npm run build && node --test desktop.test.mjs)
  python3 .github/test_desktop.py
  (cd src/backend && uv run --locked python tests/reference_bench.py)
)
```

For the optional browser leg set `LUMEN_TEST_PYTHON` to a Python executable with Playwright and `LUMEN_TEST_BROWSER` to a compatible Chromium executable before the drill. No browser packages are added to production. Use the built web dist and an isolated headless browser. [Measurements and limits](REFERENCE.md#measurements) distinguish source sidecar responses and rendered browser frames.

For focused repeats run `uv run --locked python -m pytest -W error tests/test_reference.py` twice in src/backend and `node --test tests/reference.test.js` in src/frontend. Inspect the XFAIL reasons. A corrected case should pass, unexpected errors must fail. The subprocess harness creates its own empty homes, database paths, clock and provider doubles. Do not point the child scripts at an existing ledger. Keep the [portable sequence](../tests/reference.json) and [shared trade cases](../tests/ledger-replay.json) under review. Never regenerate expectations from a running implementation.

## Phase 3A reader

Start at the root of a fresh lumen-dev checkout. Tested on Linux x86-64 with Rust and Cargo 1.101.0, rustfmt, Clippy and a C toolchain for bundled SQLite 3.55.0. No Python, Node, webview, Docker or service is needed for these checks. Fetch dependencies once before offline use.

```sh
(
  set -e
  cd src/lumen-core
  cargo fmt --all -- --check
  cargo check --locked --all-targets
  cargo test --locked --all-targets
  cargo clippy --locked --all-targets -- -D warnings
  cargo test --locked --doc
)
```

[Storage tests](../src/lumen-core/src/storage/tests.rs) include real insert refusal, independent readers, repeated opens, byte and directory comparisons including header version, malformed structures and mappings, lock contention, a committed WAL and WAL mode after close. The projection test executable checks an empty ledger when invoked without snapshot arguments. Run the [cross-language drill](REFERENCE.md#phase-3a-snapshot-comparison) with uv and Python 3.12. Preserve the Rust installation paths before switching home if using rustup. Each invocation creates two fresh ledgers. Never supply an installed path.

```sh
(
  set -e
  export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}"
  export HOME="$(mktemp -d)" TZ=UTC PYTHON_KEYRING_BACKEND=keyring.backends.fail.KeyringBackend
  export XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_DATA_HOME="$HOME/data"
  export TMPDIR="$HOME/tmp"
  mkdir -p "$TMPDIR"
  unset LUMEN_DESKTOP
  cd src/backend
  uv run --locked --python 3.12 ruff check tests/core_reference.py tests/reference_cases.py
  uv run --locked --python 3.12 python -W error tests/core_reference.py
  uv run --locked --python 3.12 python -W error tests/core_reference.py
  uv run --locked --python 3.12 python -m pytest -W error
)
python3 .github/test_desktop.py
actionlint .github/workflows/*.yml
```

Discard the disposable home after testing. Inspect the ten expected [writer failures](REFERENCE.md#writer-blockers) separately. [Ordinary CI](../.github/workflows/ci.yml) runs standalone checks and one two-ledger comparison before existing regressions. Local results cover Linux only. OS-specific locking, linking and installed upgrade behavior remain unverified by this drill.

## Phase 3B.1 planner

Run the [Phase 3A commands](#phase-3a-reader) including the existing comparison, backend regression suite and workflow checks. In the same isolated Python 3.12 environment, from src/backend, run the following.

```sh
uv run --locked --python 3.12 ruff check tests/planner_cases.py tests/planner_reference.py
uv run --locked --python 3.12 python -W error tests/planner_reference.py
uv run --locked --python 3.12 python -W error tests/planner_reference.py
# Only with full Git history
uv run --locked --python 3.12 python -W error tests/planner_reference.py --full-history
uv run --locked --python 3.12 python tests/pinned_upgrades.py
```

[Ordinary CI](../.github/workflows/ci.yml) runs one fresh [136-case drill](REFERENCE.md#phase-3b1-planner-comparison) with two independent Rust reads. No Git history is needed. The full option uses only the pinned historical writers for its four additional snapshots. The existing Python recovery suite exercises its own disposable databases. Never run startup against a comparison copy.

Standalone Rust checks include [pin and inventory tampering](../src/lumen-core/tests/history.rs), [statement boundaries](../src/lumen-core/src/planner/history.rs), [test-only steps 2 and 3](../src/lumen-core/src/planner/tests.rs) starting at markers 0 through 3, and [storage safeguards](../src/lumen-core/src/storage/tests.rs) including actual write refusal, contention, WAL and links. No future migration ships. Permission denial is exercised when the test user lacks permission to read mode 000. See the [planning boundary](MIGRATIONS.md#read-only-planning-in-phase-3b1).
