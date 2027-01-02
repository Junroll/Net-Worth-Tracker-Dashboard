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

## Phase 3B.3 foundation

Run all [standalone checks](#phase-3a-reader) and [historical comparisons](#phase-3b1-planner) in a clean checkout with private HOME and TMPDIR. In src/lumen-core use the following focused checks. The last command runs the heavy measurement outside regular CI.

```sh
cargo check --locked
cargo test --locked --lib foundation
cargo test --locked --release --lib foundation::profile::measurement::workload -- --ignored --nocapture
```

### Invariant matrix

| Area | SQL | Rust checks | Later acceptance |
| --- | --- | --- | --- |
| [Catalog](../src/lumen-core/src/foundation/constraints.rs) | 20 STRICT tables, 190 columns, 17 WITHOUT ROWID, 15 immediate RESTRICT links, 28 indexes in sqlite_schema including six partial, no views or triggers | Compare exact fingerprint, declared fields, keys and nullable shapes. Insert each table, reject invalid fields and duplicates. Check family, markers, seed counts, integrity and FKs. | Independent private source inventory and platform recovery |
| [Identity](../src/lumen-core/src/foundation/codec.rs) | 16-byte BLOBs, positive revisions, nonnegative book revision and counters | Existing bits, canonical wire keys, repeated milliseconds, collision retries, typed lookups, global disjointness, next ordinal, checked increments | Epoch and stale-write tests, every parent and editor revision, append-only deletion enforcement across commands |
| Amounts and time | Integer hundredths, decimal syntax, positive and signed shapes, day patterns, flags | Exact bounded parsing, 148 pinned currencies, Gregorian dates, UTC microseconds, JSON string money and boolean North Star tags | Settlement, replay, FX selection, valuation, toggling at zero, old binary64 reconciliation |
| [Relationships](../src/lumen-core/src/foundation/validate.rs) | Mode, side, token, statement and singleton checks, cash-leg uniqueness | Single membership, homogeneous groups, snapshot presence, two legs and compatible sides, cash transfer amounts, manual funding day, amount, currency, side and statement order | Statement residuals, chronological balances, pair product, reversal and cache invalidation |
| [Documents](../src/lumen-core/src/foundation/links.rs) | Object shape and four nullable JSON exceptions | Duplicate members, allowlists, bucket ownership and split sums, goal mirrors, graph topology, typed task references, historical planner tokens and template scopes | Full form validation, custom metadata interpretation, destructive edit guards and schedule cursor eligibility |
| [Receipts](../src/lumen-core/src/foundation/structural_tests.rs) | Unique command and slot keys, 32-byte digest, unique posting and successor and one advancing completion | Compact acknowledgements and duplicate keys, live or typed retired references, successor cycles, ownership of tokens and alert targets. A live posted leg must be a visible, unpaired cash deposit on the consumed day. Attribution and task edits cannot erase the slot. | Canonical command envelope, pending queues, lost reply, retry conflicts and restore epochs. Receipt IDs are inert. |
| [Market](../src/lumen-core/src/foundation/market.rs) | Composite slots, required fields by origin, null gap prices, bounded prior presence | Exact prices, daily labels, intraday grid, US rollup shape, UTC crypto, mask and status, direct SIP delay and mask-specific observation deadlines. The same checks apply to the bounded prior. | Exchange calendars, entitlements, actual replacement ordering, repair and retention |
| [Recovery](../src/lumen-core/src/foundation/profile/tests.rs) | FULL, foreign keys, exclusive transactions and online backup | Byte-preserving refusals, competing processes, rollback and WAL, no-replace publication, altered backup, version and commit exits, two reopens | Windows and macOS process locks, file identity, private staging, no-replace publication and crash recovery. Also power cuts, partial sector writes, device state, archive modes and installed upgrades |

The validator checks storage relationships in one image. It cannot prove historical intent, detect all old deletions, authenticate sidecars, authorize activation or certify financial results. Test-only acknowledgement fields and task form labels are internal. Treat unknown keys as exceptions pending explicit review. Preserve absent, JSON null and empty values. Use a separate historical reader for any old encodings.

**Scheduling regression for 3.16.** Put a malformed due slot between two eligible unrelated schedules. Fail the batch without any posting, slot, acknowledgement or cursor advance. Report the blocking schedule. Exercise restart, repair or deliberate isolation, then retry in due and position order. Require eventual progress of the unrelated schedules with exactly one posting apiece. Include a lost response after commit. Never partially commit the failed batch.

### Linux measurement

[Repeatable workload](../src/lumen-core/src/foundation/profile/measurement.rs), Linux 6.18.64 x86-64, AMD EPYC 9V74 guest, Rust 1.101.0 optimized, bundled SQLite 3.55.0, 4096-byte pages, rollback journal and FULL. Fixed synthetic timestamps model 25 × 7,000 equity weekdays from 1998 with a missing week and 25 × 3,000 crypto days from 2017. Include 25 explicit gap rows, reject a duplicate, retain 73,000 compact intents at 20 per day for 3,650 days. These are storage fixtures with artificial session bounds.

| Metric | One local run |
| --- | --- |
| Total, bar tree, range index, all secondary indexes | 58,359,808 / 34,197,504 / 15,167,488 / 15,278,080 bytes |
| Intent tree and process peak RSS | 8,773,632 bytes, about 120 bytes per intent. 12,560 KiB peak |
| Fill, reopen twice, separate full validation | 2.901 s, 4.085 and 4.113 s, 2.859 s |
| Raw copy, backup including source and independent evidence | 0.203 s, 1.988 s |
| Equity 2000–2019, 5,212 rows | Primary key prefix plus slot bounds, 0.880 ms mean |
| All January 2020 bars, 1,350 rows | bar_span_day_instrument_id on span and day, 9.138 ms mean |

Twenty prepared-query passes drain the rows. Same-process timings vary with cache and host load. They exclude UI and network. The wide range index accounts for nearly all secondary bytes. Unlike the [100,000-transaction prototype](IDENTITY_EVIDENCE.md#cost-and-limits), this fixture measures price and receipt trees, so its size cannot establish a transaction-layout improvement. Full validation runs at preflight and again under lock. Profile cold startup before integration and keep equivalent rejection coverage when optimizing.

### Phase 3B.3A validation

Run `cargo test --locked --lib foundation::structural_tests` and `cargo test --locked --lib foundation::market_tests` from src/lumen-core. Repeat the full [foundation checks](#phase-3b3-foundation) including the separate optimized workload.

All four one-row overrides passed SQL and escaped the reviewed validator. The [regressions](../src/lumen-core/src/foundation/structural_tests.rs) check the original fixture first and assert a specific rejection. [Posted slots](../src/lumen-core/src/foundation/validate.rs) use posting and holding keys and the unique manual cash link. A remaining live leg proves side, day and eligibility. A typed transaction tombstone proves identity alone. An edited task, attribution or current cursor cannot establish historical destination, amount or original intent. Check those when creating a slot. Keep skipped income, advancing completions and legacy advances distinct.

[Market cases](../src/lumen-core/src/foundation/market_tests.rs) check a shifted minute and microsecond, direct and legacy distinctions, crypto UTC hours and US daylight and standard time. Daily slots label dates at UTC midnight. Modern intraday bounds must lie on a five-minute grid. Only explicitly recognized US equity venues use the derived Eastern half-hour anchor. Full periods start at 09:30 through 14:30. A 30-minute tail can end at 13:00 or 16:00. The shape alone cannot establish a holiday or the actual close. Other venues retain their own local date. Exact calendars and provider-specific intervals need 3.17 evidence.

For a non-gap rollup with a known observation time, require the later of period end and every SIP constituent end plus 15 minutes. A 09:30–10:30 all-SIP hour requires 10:45. With the last three slots IEX and all preceding slots SIP, 10:30 suffices. Check one microsecond before, at and after. A gap preserves old coverage. A missing observation time makes chronology unprovable. Neither permits inference of provider delivery or entitlement. Preserve the direct confirmed five-minute SIP rule.

#### Reopen profile

The ignored workload prints nested elapsed microseconds only for its two timed opens. Inspection includes preflight. Recognition covers the catalog, integrity and one foreign-key scan. Standalone structural validation includes a second foreign-key scan, receipts and market checks. Each layer also has independent callers. Preserve both passes because inspection precedes SQLite exclusion and the source can change. A journal or WAL requires private recovery before inspecting the source. The clean DELETE-mode workload copied no sidecars.

Three runs per variant on the Linux guest above gave six opens per variant. The reviewed validator took 4.304–5.538 s, median 4.640 s. The revised validator took 3.539–4.720 s, median 4.270 s. The fixture, page size and storage policy were unchanged. Stage medians below use four separately instrumented opens of the original validator and six final opens. These are inclusive measurements in milliseconds. Do not add medians.

| Stage | Original preflight | Original locked | Revised preflight | Revised locked |
| --- | ---: | ---: | ---: | ---: |
| Entire check | 1526 | 3008 | 1218 | 3024 |
| Catalog and markers | 0.15 | 0.19 | 0.13 | 0.14 |
| Integrity | 673 | 2151 | 647 | 2429 |
| Recognition FK scan | 39 | 41 | 43 | 47 |
| Structural total | 963 | 837 | 480 | 573 |
| Structural FK scan | 37 | 38 | 40 | 51 |
| Receipts | 242 | 282 | 60 | 67 |
| Bar validation | 537 | 520 | 368 | 454 |

Revised profile and SQLite lock acquisition medians were 0.043 and 0.853 ms. Receipt validation compares exact bytes after JSON serialization to prove uniqueness, falling back to the original duplicate-member check for any other spelling. Market validation borrows text and checks exact date shape without formatting another string. Every row is still checked. A 16 MiB SQLite cache trial roughly doubled peak RSS without a reliable benefit and was discarded. Full integrity dominates the locked check. Runs share filesystem caches and host load varies. Measure cold storage on supported systems before integration. Do not extrapolate to application launch.

## Phase 4A accounts and holdings

Use the isolated environment in [Phase 3A](#phase-3a-reader) and repeat its checks plus the [full-history planner and pinned upgrades](#phase-3b1-planner). Add the following from the repository root. All paths used by the new domain tests are disposable. The separate Python comparison runs explicitly.

```sh
(
  set -e
  cd src/lumen-core
  cargo check --locked --lib
  cargo build --locked --lib
  cargo build --locked --release --lib
  cargo test --locked --lib foundation::accounts
  cargo test --locked --doc
  cd ../backend
  uv run --locked --python 3.12 ruff check tests/accounts_reference.py
  uv run --locked --python 3.12 python -W error tests/accounts_reference.py
)
```

The [domain tests](../src/lumen-core/src/foundation/accounts/tests.rs) exercise the ordinary [Local methods](../src/lumen-core/src/foundation/accounts/mod.rs) against the verified Rust catalog. Only tests construct sessions. Compile-fail examples check both raw construction and opening a path. Python still owns every application operation.

| Source contract | Typed behavior and evidence |
| --- | --- |
| [Forms](../src/frontend/src/ui/forms.tsx), [model](../src/frontend/src/core/model.ts) and [dashboard](../src/backend/app/services/dashboard.py) | All 16 explicit choices, including misleading names. Form defaults and duplicate rejection, distinct same-name dashboard submissions, collapsed whitespace and case-folded banks, independent labels, account and holding positions. Portfolios appear first. Singles follow their child's position. Book indexes are transient. |
| [Accounts](../src/backend/app/services/accounts.py) and [dispatch](../src/backend/app/services/dashboard_commands.py) | Create, partial edit, confirm, archive and restore. Type, currency and membership are absent from the edit patch. Preserve manual opening amounts, bucket documents, other settings and original close date. Block closure with unfinished income. Checking and Savings use dated decimal APY, latest effective rate and a prior undated fallback. |
| [Holdings](../src/backend/app/services/holdings.py), [postings](../src/backend/app/services/postings.py) and [transactions](../src/backend/app/services/transactions.py) | One cash child for new USD portfolios. New market holdings require supplied facts or an existing compatible instrument. No symbol-only provider inference. Nonzero cash creates a visible deposit first. Ordered opening buys use no funding leg. Zero cash and manual amounts use the opening field. Imported partial snapshots remain partial. Funding requires exactly one eligible cash child. Ambiguity, duplicate tickers, mixed markets, missing facts or a bad later row fail atomically. |
| [Removal](../src/lumen-core/src/foundation/accounts/remove.rs) and [writer risks](REFERENCE.md#writer-blockers) | Check goal links including buckets, tasks, templates, income, cross-account pairs, payments and UUIDs in custom metadata. Remove owned history child-first, preserving alert targets and historical slots through typed tombstones. Individual removal is limited to an empty portfolio instrument. Split and reparent refuse even without dependencies. HTTP compatibility operations do not become dashboard features. |
| [Writer](../src/lumen-core/src/foundation/writer.rs) | BEGIN IMMEDIATE before scope, intent and editor checks. SHA-256 over the ordered accounts/v1 request includes ledger, epoch, key and typed command, including preconditions. Reuse returns the compact committed result only for an identical digest and epoch. Compare PK-ordered digests of all 20 tables around refusals. Exercise stale group, member, instrument and posting versions, restore, lock contention, exhausted counters and injected posting and receipt failures. Reopen files through the real catalog, integrity, FK and structural checks. |

The [offline comparison](../src/backend/tests/accounts_reference.py) uses the existing isolated Python child, clock, provider doubles and strict JSON comparator. At restart, Python a2 and i1 correspond to the UUIDs returned by the Education and Savings commands at display indices 0 and 1. Compare ordered account fields, the two deposits and fractional buy in insertion order and APY history with explicit expected values. Use decimal strings and minor units for typed fields. No quote, settlement or computed valuation is compared. Never regenerate the frozen Phase 2 cases.

**Limits.** Full recognition, structural scans and conservative daily cache invalidation favor correctness in this isolated slice. Measure their cost before integration. Treat UUIDs in opaque metadata as possible links. Arbitrary prose cannot prove a relationship. Keep transaction replay, settlement, reversals, hidden payment editing, general funding and projection rebuilding for later review. The ten live Python expected failures remain separate.

## Phase 4B.1 cash and buckets

Use the disposable Linux environment in [Phase 3A](#phase-3a-reader). Preserve the Cargo and rustup paths before changing HOME. Run in a fresh checkout with cached dependencies, private TMPDIR and no installed profiles. Repeat [4A](#phase-4a-accounts-and-holdings), the reader and [planner](#phase-3b1-planner), including the pinned writers when available. Keep the large profile workload opt-in.

```sh
(
  set -e
  cd src/lumen-core
  cargo fmt --all -- --check
  cargo check --locked
  cargo check --locked --lib
  cargo check --locked --all-targets
  cargo build --locked --lib
  cargo build --locked --release --lib
  cargo test --locked --lib foundation::accounts
  cargo test --locked --all-targets
  cargo test --locked --doc
  cargo clippy --locked --all-targets -- -D warnings
  cd ../backend
  uv run --locked --python 3.12 ruff check tests/*reference*.py tests/planner_cases.py
  uv run --locked --python 3.12 python -W error tests/cash_reference.py
  uv run --locked --python 3.12 python -W error tests/accounts_reference.py
  uv run --locked --python 3.12 python -m pytest -W error -rx
)
```

The [cash comparison](../src/backend/tests/cash_reference.py) runs the real dashboard commands with offline doubles and the compiled Rust commands against separate synthetic files. Both reopen. The [strict comparator](REFERENCE.md#json-comparison-rules) checks both projections against explicit expectations and each other. Account indices replace numeric and UUID identities. Visibility maps the event key to its leg. Calendar days use the fixed clock. Monetary fields use exact strings of hundredths, including signed splits. Keep leg order by day and sequence, event order by sequence, split order, omitted fields and nulls. The shortfall assertion checks the Python 409 and detail and the Rust bucket and day before comparing refusal and unchanged financial results. Ordinary CI runs the Rust case, reader and short planner. Run both cash and accounts cross-language comparisons explicitly.

| Evidence | Local result |
| --- | --- |
| [Replay](../src/lumen-core/src/foundation/accounts/cash/replay.rs) and [commands](../src/lumen-core/src/foundation/accounts/tests/cash_cases.rs) | 28 focused tests including 4A. Same-day deficits may clear before close. Later shortfalls, negative Unallocated and nonzero archived balances fail. Hidden payments and trade funding affect cash. A positive opening with neither holding date nor explicit account start fails closed. |
| Transfers | USD 500 and CAD 10 become USD 475 and CAD 60 for USD 25 sent and CAD 50 received. Distinct sequential legs share a pair. Only the withdrawal is visible. Check both memberships, currencies, dates, closure and versions. Preserve the destination review date. |
| Annotations and buckets | Missing source on classification retains prior spelling. Explicit empty clears an optional source. Leaving earned income clears attribution while preserving occurrence evidence. Removing Interest or Dividend splits can invalidate later moves. Deletion merges zero parts, advances edited posting revisions, removes self-moves and blocks goal links. |
| Reservation and recovery | Compare all 20 PK-ordered digests around refusals. Exercise contention, an abort after debit, receipt failure, partial batch edits, partial bucket rewrites, stale destination and conflicting namespaces. Reopen through catalog, integrity, foreign-key and structural checks. An identical retry returns the saved result even after later edits. |
| Independent comparisons | Three balances, nine signed legs and seven visible events matched, including same- and cross-currency transfers, backdating, valuation and rejection. Both reader and short planner repeats, the 140-case planner and four pinned recovery drills passed. Python had 259 passes with the same ten [expected failures](REFERENCE.md#writer-blockers). |

On Linux the final all-target run passed 96 library tests and three history tests, with the empty projection target successful and one workload ignored. Both compile-fail doctests passed. On the first parallel run the existing `upgrade_failures` test reported `profile busy`. The individual retry, the full parallel rerun and all 14 serial profile tests passed without changing the harness. The cause remains unconfirmed.

**Limits.** The [cash writer](../src/lumen-core/src/foundation/accounts/cash/mod.rs) shares the 4A reservation and invalidation policy. It loads the book before and after each new command, then replays affected groups. Full membership versions include posting revisions. Measure read, digest, validation and cache rebuild costs before integration. No new session constructor or live path exists. Python retains ownership. New market settlement, general reversal and cross-domain edits require separate review.

## Phase 4B.1A archived deposits

Repeat the [4B.1 checks](#phase-4b1-cash-and-buckets). For the three focused regressions run `cargo test --locked --lib archived_deposit` in src/lumen-core. Run `uv run --locked --python 3.12 python -W error tests/cash_reference.py` in src/backend for the separate [offline comparison](../src/backend/tests/cash_reference.py).

On the reviewed base, constructing a funding endpoint and executing with a refreshed endpoint both failed with `closed` for a classifiable deposit. [Selection::new](../src/lumen-core/src/foundation/accounts/cash/classification.rs) selects existing cash for annotations. New activity still requires an open account. The comparison changes a USD 5 deposit to Gift without a source and checks the reopened closure date, eligibility, note and USD 3 / USD 2 split. The [Rust tests](../src/lumen-core/src/foundation/accounts/tests/cash_cases.rs) also compare all 20 tables on retry and on refusals, including a stale second account and a split removal that would invalidate a later bucket move.

## Phase 4B.2 investment trades

Repeat the [4B.1 checks](#phase-4b1-cash-and-buckets) with the same disposable environment. From the repository root, add the following focused checks.

```sh
(cd src/lumen-core && cargo test --locked --lib trade_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/trade_reference.py)
```

The [offline comparison](../src/backend/tests/trade_reference.py) checks two reopened ledgers against explicit expectations and each other. USD 100 buys 0.5 SYN at 20.10, leaving 89.95. Selling 0.2 at 25 leaves 0.3 units and 94.95. Match exact inputs, signed pairs, visibility, notes, mismatched totals and oversales. The [Rust cases](../src/lumen-core/src/foundation/accounts/tests/trade_cases.rs) also check same-day order, later shortfalls, snapshot openings and all 20 table digests on refusals, injected failures and retries.

The [trade command](../src/lumen-core/src/foundation/accounts/trade/mod.rs) uses explicit USD instrument facts or an existing instrument for new grouped purchases. Standalone trades require the existing holding. Funding uses internal cash, another active USD balance or no cash leg. Only internal funding can create cash. Replay checks units after each trade and cash including Unallocated at each day end. Python retains live ownership pending review and eventual cutover.

**Observed differences on 104b5d8.** With USD 100 each in a brokerage and checking, Python accepted a January 5 buy with both selectors and used checking. It then accepted a January 2 buy before that holding opened. Rust excludes conflicting selectors by construction and enforces the opening date. For 0.125 times 8.0399999999999999999999999999999999999999, Python decimal context rounded the intermediate product to the half-cent boundary and settled 101 cents. [Exact multiplication](../src/lumen-core/src/foundation/accounts/trade/exact.rs) gives 100 cents just below the boundary and 101 at 8.04.

## Phase 4B.3 transaction corrections

Repeat the [4B.2 checks](#phase-4b2-investment-trades) in the disposable environment. For a focused run from the root use the following commands.

```sh
(cd src/lumen-core && cargo test --locked --lib reversal)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/cash_reference.py)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/trade_reference.py)
```

The dashboard edits deposit classifications and sources in place. Other corrections delete a visible posting and re-enter it with a fresh request. [Rust removal](../src/lumen-core/src/foundation/accounts/reversal.rs) accepts archived history without reopening the account. Openings and valuation deltas are eligible when posted. Removing a transfer also removes the receiving deposit. Removing a funded trade also removes the stored cash settlement. Manual payment cash stays with its event and statement. Consumed occurrences retain their original posting IDs through retirement. Unresolved income ownership or missing slot evidence on an attributed deposit blocks removal.

Check USD 500 and CAD 10 becoming 475 and 60, then 500 and 10 after reversal. Check 0.3 units and USD 94.95 becoming 0.5 and 89.95, then USD 100. A zero-unit history remains until its last trade is removed. Retire an unreferenced grouped holding and keep empty cash at zero. Refuse a final standalone trade to avoid the [orphan defect](REFERENCE.md#writer-blockers). For both paired paths compare all 20 table digests after faults before the second deletion and at receipt insertion.

## Phase 4C manual events

Repeat the [4B.3 checks](#phase-4b3-transaction-corrections) with disposable databases. From the root add the following checks.

```sh
(cd src/lumen-core && cargo test --locked --lib manual_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/manual_reference.py)
```

The [offline comparison](../src/backend/tests/manual_reference.py) maps statement and funding IDs to row positions. With USD 80 owed and 430 cash, linking the second payment changes only the statement remainder from 75 to 50. Unlink and reverse it to recover 105 owed, 75 outstanding and 455 cash. Both writers refuse excess allocation and deleting a referenced statement.

[Manual replay](../src/lumen-core/src/foundation/accounts/manual/replay.rs) checks every event in day and sequence order, including after the requested date. [Rust tests](../src/lumen-core/src/foundation/accounts/tests/manual_cases.rs) compare all 20 tables after injected faults and retries. New entries require active accounts and mark only the manual account checked. Historical links and removals preserve closure and review dates. Rust rejects unsupported funding and checks both opening dates. The [Python payment deletion blocker](REFERENCE.md#writer-blockers) stays pinned. Rust denies direct removal of hidden cash and preserves the unrelated USD 77 deposit, leaving 577.

## Phase 4D.1 investment basis

Use the [disposable environment](#phase-3a-reader) and locked Rust checks. From the root run both commands offline after caching dependencies.

```sh
(cd src/lumen-core && cargo test --locked --lib trade_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/basis_reference.py)
```

The [comparison](../src/backend/tests/basis_reference.py) checks 11 checkpoints across three accounts holding SYN before and after reopening. It compares decimal strings against independent values and intercepts the final Python report before float conversion. [Rust tests](../src/lumen-core/src/foundation/accounts/tests/trade_cases/basis_cases.rs) also check all 20 table digests, backdating, reversal and legacy shortfalls. A sale closing the first history leaves USD 7 realized and −7 invested. Rebuying half a unit at 20 leaves 10 basis and 3 invested.

[Balance::investment](../src/lumen-core/src/foundation/accounts/basis.rs) accepts all trades or an inclusive day. Units are exact. The dec library supplies division and 64-significant-digit half-even operations in Book order. Basis equals net invested plus realized within accumulated rounding at that precision. Reported average divides directly at 28 digits. Monetary fields round half up per holding. Snapshot evidence starts on the holding opening day, then falls back to Eastern creation day or explicit account start. Undated snapshots support current reads only. Missing quantity or purchase price has an explicit flag alongside Python's zero default. Only negative unit prefixes set shortfall.

**Precision exceptions.** Buying and selling 1.0000000000000000000000000001 units at 1 leaves 1E-28 units and basis in Python because signed() negates at 28 digits. Rust closes exactly. For 0.125 at the [just-below-tie price](#phase-4b2-investment-trades), both books report 1.00 basis despite Python settling 1.01. Rust retains v1 snapshot decimals through multiplication, avoiding Python's float quantity conversion and 28-digit intermediate rounding. For example, 1 × 1.00499999999999999999999999999 reports 1.00 in Rust and 1.01 after that intermediate rounding. Rust also permits wide monetary outputs such as 1E126 where Python money() raises InvalidOperation.

## Phase 4D.1A imported holdings

Run `cargo test --locked --lib basis_cases::imported_` in src/lumen-core, then repeat the [basis checks](#phase-4d1-investment-basis). The [synthetic imports](../src/lumen-core/src/foundation/accounts/tests/trade_cases/basis_cases.rs) start with 0.25 units and a 999 valuation. Missing purchase price blocks a buy or sale without changing any of the 20 tables. An explicit zero cost remains zero.

With a purchase price of 4, the opening follows the reader's holding date, Eastern creation day or explicit account start, in that order. Creation at 01:00 UTC on January 5 means January 4 in New York. A January 6 buy leaves January 3 empty and January 4–5 at 1 basis. Check retry, same-day order, reversal and reopen. Undated positions remain readable as current only.

## Phase 4D.2 portfolio valuation

Use disposable files and the [locked basis checks](#phase-4d1-investment-basis). From the root run

```sh
(cd src/lumen-core && cargo test --locked --lib valuation_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/valuation_reference.py)
```

The [offline comparison](../src/backend/tests/valuation_reference.py) exercises Python positions, investments and reconstruction against [Rust](../src/lumen-core/src/foundation/accounts/tests/trade_cases/valuation_cases.rs) across reopen. Seven dates separate missing prices from missing FX. The two January 5 FX cases compare Python reconstruction and Rust against a Fraction oracle. Expect 220.63 net worth from 220.625 even though displayed assets less liabilities give 220.62. Verify all 20 Rust table digests. USD 100 portfolio cash, 30 equity, CAD 65 at 1.30 and USD 20 debt give 150 available cash and 160 net worth.

[Local::valuation](../src/lumen-core/src/foundation/accounts/valuation/mod.rs) takes a clock and either `View::Current` or `View::Completed(day)`. Current summaries include closed, excluded and sold-out positions by kind and currency. Active accounts contribute to USD totals only when included. Completed days require native rows even for excluded accounts. Missing required inputs withhold USD totals. An undated standalone snapshot remains current-only and blocks historical replay. Other investment follows recorded kind, correcting Python reconstruction’s equity assumption for crypto.

[Market reads](../src/lumen-core/src/foundation/accounts/valuation/market.rs) seek once per active instrument and span. Current uses the latest finished interval by end time, then confirmed, legacy, provisional, then 1d, 1m, 5m, 1h. This replaces Python’s timestamp and insertion ID tie rule. Quote time is source time or interval start. Older days and newer gaps flag stale prices without current expiry. Displaced bars stay displaced. Fallback order is last trade, saved price, purchase price for an absent or 1.0 saved price, then stored value when multiplication is impossible. A lone 1.0 remains a flagged legacy default. Missing cost and shortfall stay reviewable.

Completed days use confirmed or legacy daily closes by market day, through seven calendar days for equities and same day for crypto. Later receipts can repair past days up to the read clock. Both views divide native major units by local units per USD from day zero through seven back. Invalid selected decimals are flagged during valuation. Regular validation stays strict. Holding products use a 162-digit decimal context. Both views use exact rational FX contributions and round each USD field independently to cents, with ties away from zero. Round value to cents before subtracting precise basis, then round gain before percentage division at 28 digits. Sum reported holdings and round USD totals only after conversion. Reported balances must fit signed v1 hundredths.

## Phase 4D.3 daily history

Repeat the [valuation checks](#phase-4d2-portfolio-valuation) and locked Rust suite. From the root run

```sh
(cd src/lumen-core && cargo test --locked --lib fifteen_year_history -- --nocapture)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/history_reference.py)
```

The [offline comparison](../src/backend/tests/history_reference.py) calls Python `valuation.reconstruct` directly. Check 16 daily native and USD results, a January 17 gap despite January 18 evidence and a January 5–10 slice. The [Rust tests](../src/lumen-core/src/foundation/accounts/tests/trade_cases/valuation_cases/history_cases.rs) compare independent completed-day reads, reopened output and all 20 table digests. The 15-year test times recognition, validation and book loading separately from replay and checks SQLite statement run counts. Structural validation still inspects all bars once.

[Local::daily_history](../src/lumen-core/src/foundation/accounts/valuation/history.rs) takes a clock and inclusive DateRange ending before ledger today. Empty and pre-opening days have zero totals and no accounts. Charts omit those leading dates, matching the first-opening cutoff in [snapshots](../src/backend/app/services/snapshots.py). Use `complete()` before any future publication. The first missing quantity, close or required FX rate leaves a diagnostic prefix and a dated cause. Invalid ledger state and overflow return errors.

Follow [dashboard chartFractions](../src/frontend/src/ui/app.tsx) and [YTD initialization](../src/frontend/src/ui/api.tsx). Daily spans use 30, 183 and 365 days plus YTD from January 1 (one day back on January 1). Use Sunday closes over 1,825 days and month ends over 5,475 days. Keep the first available and last completed dates once, including partial periods. A missing anchor has no baseline. A separate live valuation requires continuous coverage through yesterday. This uses the dashboard's 183-day 6M span over the 180 days in [history.py](../src/backend/app/services/history.py). Never substitute execution prices, today’s marks or [client replay](../src/frontend/src/core/model.ts) for missing completed history.

## Phase 4D.3A investment charts

Repeat the [daily checks](#phase-4d3-daily-history) and run these offline from the root with locked dependencies available.

```sh
(cd src/lumen-core && cargo test --locked --lib intraday_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/intraday_reference.py)
```

The [comparison](../src/backend/tests/intraday_reference.py) checks bounds, ordered UTC milliseconds, prices and missing streams against 16 calls to [intraday and weekly](../src/backend/app/services/intraday.py). [Rust tests](../src/lumen-core/src/foundation/accounts/tests/trade_cases/intraday_cases.rs) verify baskets separately and compare all 20 table digests across reads and reopen. Two equity instruments use four bar statements in either horizon. Day seeks backward to the first eligible session and then reads that session for each ID. Week reads both indexed spans. A long run of ineligible bars can extend discovery. Structural validation still visits all bars once per request.

[Local::quote_window and investment_chart](../src/lumen-core/src/foundation/accounts/valuation/intraday/mod.rs) follow [dashboard windows](../src/backend/app/services/dashboard.py) and the [visible chart consumers](../src/frontend/src/ui/markets.tsx). The older market totals route can substitute execution prices. Rust keeps missing evidence explicit. Use the raw window for prices, inspect chart availability and skip unavailable samples. Never plot a partial sum.

| Window | Evidence |
| --- | --- |
| Equity 1D | Latest regular session observed for any requested instrument, Eastern 09:30–16:00 or 13:00 early close. Five-minute start labels. A prior session is stale for the aggregate during scheduled trading. |
| Crypto 1D | Rolling 24 hours of five-minute starts including UTC midnight. Only tagged five-minute bars qualify. |
| Equity 1W | Seven Eastern dates. Actual 09:30 opens, completed session-aligned hours and final half hours, then at most one newer five-minute tail per symbol today. No overnight carry. |
| Crypto 1W | Rolling seven days of UTC hour ends. A separate current endpoint requires a five-minute bar ending less than five minutes ago or an observed provisional update. No duplicate hourly endpoint. |

One day reprices today's units and cash. Week uses the New York sample date for both markets. The Investments tab includes active accounts excluded from net worth. Group units by instrument before rounding each product to cents and adding cash. Rust retains exact quantities where JavaScript rounds units to ten decimal places. Accounting still rounds per holding. Keep currencies separate and use recorded crypto kind for Other investment.

No future receipts or sources qualify. A forming five-minute close requires provisional status and a receipt. Actual opens can precede interval completion. A legacy untyped tick, close-stamped tick at the bell or nominal full hour extending past the session cannot establish a valid final interval. Recurring closures follow the dashboard calendar. Exceptional closures and other venues need separate calendar evidence.

## Phase 4D.3B weekly target isolation

Repeat the [investment chart checks](#phase-4d3a-investment-charts). Compare projected samples and availability separately from the shared raw window. Rust deliberately corrects the broader timeline in React’s unchanged `weekSeries`. Only a tick for a position in the target’s basket on that New York date can create a weekly sample or mark it live. Unrelated ticks cannot satisfy the two-point minimum. Earlier quotes remain available for valid carry, with equity prices reset each session. A live aggregate still needs current evidence for every required symbol.

## Phase 4D.4 completed-day cache

Repeat the [weekly and daily checks](#phase-4d3b-weekly-target-isolation) and [locked suite](#phase-3a-reader). From the root run

```sh
(cd src/lumen-core && cargo test --locked --lib cache)
(cd src/lumen-core && cargo test --locked --release --lib fifteen_year_cache -- --nocapture)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/cache_reference.py)
```

[Local::cached_history](../src/lumen-core/src/foundation/accounts/valuation/cache/mod.rs) returns ordered native and USD hundredths, actual coverage and worker state. Only Current certifies freshness. Pending can retain complete stale days or just a compatible prefix. Incomplete keys require a forced check. Unbuilt and incompatible versions expose no rows. A successful empty evaluation can have a watermark without rows. Reads validate the file and load the book without valuation replay.

[Local::refresh_history](../src/lumen-core/src/foundation/accounts/valuation/cache/refresh.rs) captures inputs in one read transaction, replays outside SQLite and checks the same reserved connection, ledger, epoch, zone and worker before atomic publication. A gap preserves successful rows and queues the whole attempted range. Full checks count key and value differences through the prior watermark, including expected edits. New days do not count. Repeat six calendar months from the successful full check, clamping at month end.

[Invalidation](../src/lumen-core/src/foundation/invalidation.rs) takes the earliest old or new movement, opening, closure, FX or bar date. Inclusion starts at opening. A provider or basis change without a bound requests full replay. Removal and currency changes trim incompatible whole days. Classification, confirmation, display metadata, bucket allocation, payment links and retries preserve history. Unpublished fixture rows have no coverage guarantee.

The [offline comparison](../src/backend/tests/cache_reference.py) checks 12 days, backdating and scheduled repair against Python. [Rust fixtures](../src/lumen-core/src/foundation/accounts/tests/trade_cases/valuation_cases/history_cases/cache_cases.rs) separately test ties, gaps, concurrency, rollback and drift. Expect two missing, one extra and two changed rows. A four-day repair touches 33 rows including metadata. A warm read writes none. Timings include strict validation.

## Phase 4E financial integration

Run `cargo test --locked --lib integrated_` in src/lumen-core. Repeat the [4D.4 checks](#phase-4d4-completed-day-cache) sequentially with disposable profiles. Let recovery tests finish before running comparisons that build the same executable.

The [integration cases](../src/lumen-core/src/foundation/accounts/tests/trade_cases/valuation_cases/history_cases/cache_cases.rs) check a funded sale and reversal at two marks. At the USD 15 close, net worth changes from 162.50 to 162.25. At the USD 18 live mark it changes from 164 to 164.50. Replaying the sale request after reversal must leave the reversal intact. Separately, newly eligible January 3 FX takes precedence over a January 6 withdrawal. Removing FX leaves complete rows pending across restart until corrected evidence repairs them.

## Phase 5A.1 fixed income

Run the [locked suite](#phase-3a-reader) and these checks sequentially with disposable profiles.

```sh
(cd src/lumen-core && cargo test --locked --lib income_cases)
(cd src/backend && uv run --locked --python 3.12 python -W error tests/income_reference.py)
```

[Local::fixed_income and record_income](../src/lumen-core/src/foundation/accounts/cash/income.rs) bind one manual request to a schedule, revision, token, due date and versioned cash destination. Either auto setting permits manual confirmation. A posted slot owns the original task and date permanently, even after attribution changes or reversal. It has no successor. The command receipt recovers the accepted posting ID. A fresh installment needs a fresh read and intent.

An earlier linked deposit consumes no date by itself. Hold a same-day link to this token anywhere, or an unpaired same-day deposit without a slot matching destination, normalized source, income type and amount. Do not infer ownership or relink it. The [Rust cases](../src/lumen-core/src/foundation/accounts/tests/income_cases.rs) retain an unrelated same-amount Gift, interleave two SQLite writers, abort at receipt insertion and verify one history repair. The [offline comparison](../src/backend/tests/income_reference.py) checks a USD 25 Paycheck on January 31, a reopened USD 125 balance and February 28 then March 31. Duplicate and retry safeguards are Rust-specific.

## Phase 5A.2 variable confirmation and skip

Repeat the [5A.1 checks](#phase-5a1-fixed-income). The offline comparison now reopens after each action. With a USD 25 estimate, confirming 37.42 on January 31 takes 100 to 137.42. Skipping February 28 preserves that balance and January’s last posting date. Confirming 12.58 on March 31 leaves 150 and April 30 due.

[Variable confirmation](../src/lumen-core/src/foundation/accounts/cash/income.rs) requires an active manual schedule due by the ledger day and an exact positive amount up to 10¹² native units. Matching and posting use the actual amount. The estimate stays unchanged. Skip accepts one active fixed or variable date, including a future date and automatic fixed schedules. It preserves the last posting date, cash, attribution and cache. Both actions require a current schedule and cash destination. Rust follows the [menu](../src/frontend/src/ui/IncomeSchedules.tsx) by rejecting paused skips that [Python](../src/backend/app/services/income_schedules.py) permits directly. Ended schedules reject both actions.

[Rust tests](../src/lumen-core/src/foundation/accounts/tests/income_cases/installments.rs) separately check both writer orders, rollback, replay after later installments, rewinds, same-day ambiguity and the original record-income/v1 digest. Confirmation and skip use separate intent namespaces and the same permanent task/date key.

## Phase 5A.3 income lifecycle

Repeat the [income checks](#phase-5a1-fixed-income). The [offline comparison](../src/backend/tests/income_reference.py) reopens after pause, automatic resume and retroactive end. [Income state](../src/lumen-core/src/foundation/accounts/cash/income/lifecycle.rs) includes paused and ended schedules, including historical bindings after archive. Only active schedules can post or skip. Active and paused schedules block account archive. Ending either accepts January 1, 1900 through the ledger day and preserves previous payments.

[Lifecycle tests](../src/lumen-core/src/foundation/accounts/tests/income_cases/lifecycle.rs) resume January 31 on March 31 in New York. Rust permanently skips January and February. Manual and variable schedules stay due with USD 100. Automatic fixed income posts USD 25 once and moves to April 30. Resuming April 5 skips all three dates with no payment. Tests also cover a 522-week gap, competing writers, receipt rollback and unchanged cache state on schedule-only transitions. Permanent skipped slots and intent replay are Rust guarantees.

## Phase 5A.4 income schedule saves

Repeat the [income checks](#phase-5a1-fixed-income). The [offline comparison](../src/backend/tests/income_reference.py) starts at USD 100. A USD 25 automatic save on January 31 and a title edit on February 28 leave USD 125 and USD 150 respectively, with March 31 due. Separately, enabling automation on April 5 with January 31 still due posts all three dates, leaving USD 175 and April 30 due.

[SaveIncome](../src/lumen-core/src/foundation/accounts/cash/income/save.rs) uses a tagged action in save-income/v1. Creation starts at revision 1. Each edit or reactivation advances the task revision once, independent of installment count. Paused edits stay paused. Historical creation accepts archived cash and makes no payment. Only an unchanged active or paused due date can remain overdue. A changed date or cadence resets the anchor.

[Rust safeguards](../src/lumen-core/src/foundation/accounts/tests/income_cases/save.rs) include versioned destinations, permanent receipts, duplicate contention and rejection of dates at or before a future skip even after retroactive ending. Injected failure and same-day ambiguity on installment two preserve every table across reopen. Schedule-only changes leave financial history intact. Posting invalidates from the earliest affected day.

## Phase 5A.4A duplicate income review

Repeat the [income checks](#phase-5a1-fixed-income). The [duplicate cases](../src/lumen-core/src/foundation/accounts/tests/income_cases/save/duplicate.rs) start with USD 100. January 31 automatic income of 25 leaves 125 through warning and cancellation. Explicit confirmation produces 150 and two independent slots. Both February installments bring cash to 200. Check all table digests on warning, stale review, injected failure and replay.

[Review](../src/lumen-core/src/foundation/accounts/cash/income/save/duplicate.rs) compares normalized source, account, currency, type, exact amount or estimate, both modes, cadence, relevant anchor and installment date. Paused schedules count. Self, ended history and unchanged edits are exempt. An advanced automatic match requires the last date, a surviving posted slot with matching holding and cash, and the expected next date. These facts cannot establish original intent after edits or reconstruct reversed history. Calendar convergence alone is insufficient. Python can accept the second advanced automatic save silently or reject a matching manual or future save. Rust deliberately offers review in all three cases.

### Future adapter

1. Submit a fresh save-income/v1 request. Retain the request and downcast a potential_duplicate_income error to DuplicateIncome. The transaction has rolled back. Keep the typed warning in the adapter and display its safe fields, including paused status and previously posted dates.
2. Show the destination, currency, amount, cadence, modes and dates. List payment_dates, count and total immediate credit or explicitly say no credit now. Cancel discards the warning without a write.
3. Only on Create anyway or Save anyway, call warning.confirm with the original request. Submit that exact request to confirm_income_save under confirm-income-save/v1 using the original unspent key. Recheck the ledger day, scope, form, action, versions, matches and payment dates. On stale state refresh and restart review without carrying approval forward.
4. After a lost reply retry the exact submitted operation, including its key and review digest for a confirmed save. Never generate a new key for a retry. Ordinary installment execution and resume never request duplicate approval.
