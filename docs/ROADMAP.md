# Lumen Local architecture roadmap

**Planning baseline · 27 December 2026**

[3.11.1 · 582270d](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/582270d2371255eff58a85b44afa59eb1402754c) is the complete Python-backed desktop baseline on `main`. Develop the migration on `lumen-dev`. The milestones below describe proposed work. This document changes no runtime behavior or database format.

## Destination

Keep one React and TypeScript interface. Run the financial engine and SQLite locally in a standalone Rust library called `lumen-core`. Tauri provides the native shell. A person with no account and no network connection can still open their ledger, enter transactions, review cached values and recover their data.

| Layer | Responsibility |
| --- | --- |
| React | Views, interaction, navigation, chart rendering, accessible controls and display formatting |
| TypeScript client | Typed commands, response decoding and screen state. Keep the existing request boundary during the port |
| Tauri shell | Thin command handlers, app directories, file pickers, credential storage, window lifecycle, signed updates and platform permissions |
| Rust core | Financial rules, validation, transactions, schedules, projections, data access, backup semantics and provider orchestration. No Tauri dependency |
| Adapters | Implement market and FX requests, clocks, credential access and filesystem operations behind narrow interfaces. Test with deterministic substitutes |
| SQLite | Private ledger, record identities, preferences, market caches, dated FX and rebuildable projections |

Retire the Python executable, FastAPI, private process pipe, Docker and browser server after native parity. Keep Vite for development and UI tests. Use Tauri dev for the full application. Do not build a replacement Rust HTTP server.

## Delivery sequence

| Target | Deliverable | Evidence required before moving on |
| --- | --- | --- |
| 3.12.0 | Audit, development rules and versioned upgrades | Supported existing ledgers upgrade safely, interrupted upgrades recover, repeat startup makes no changes |
| 3.13.0 | Reference results and contract tests | Repeatable fixtures cover financial outputs, mutations, errors, backups and desktop startup |
| 3.14.0 | Rust core, SQLite and identity decision | Both runtimes read equivalent isolated data, apply one migration history and preserve links |
| 3.15.0 | Accounts, transactions, valuation and history | Replayed balances, cost basis, reversals and charts agree with reviewed expected results |
| 3.16.0 | Remaining domains and recovery | Feature workflows, scheduled operations and archive round trips pass against Rust |
| 3.17.0 | Provider choice and market history | Feed reconciliation, provider rebuilds, offline use and graph behavior pass |
| 3.18.0 | Complete native integration | Signed upgrades from 3.11.1, cold launches and restore tests pass on each desktop target |
| 4.0.0 | Rust-only desktop release | Clean installation and upgrade work without Python, Docker or a local HTTP service |
| 4.1.0 | Mobile targets | iOS and Android device tests cover local persistence, recovery, foreground refresh and responsive UI |

## Phase 0A · Distribution and development isolation

Keep the Python baseline on main and run architecture work in [Lumen Lab](DEVELOPMENT.md) on lumen-dev. CI covers ordinary pushes. Request Lab installers through Actions or the head subject marker `[build lab]`. Only a confirmed [main release](UPDATES.md) can publish. Finish environment protection and side-by-side acceptance before treating isolation as verified. The schema and financial port remain future work.

## 3.12 · Audit and migrations

1. Inventory the actual schema, relationships, indexes, triggers, settings JSON, compatibility paths, exports, scheduled jobs and all readers and writers. Document each source of truth. Identify duplicate calculations and unused code. Remove code only after proving its callers are gone or covered by equivalent behavior.
2. Add repository guidance in `AGENTS.md`. Require regression tests for financial changes, a migration for schema changes, isolated provider access, no private fixtures or credentials, and synchronized documentation. Extend strict TypeScript checks and move direct DOM event bindings into component lifecycles as features are touched. Split large UI modules along tested feature boundaries.
3. Give the database an independent, monotonic schema number using SQLite `PRAGMA user_version`. Store ordered, immutable SQL migrations once for Python and Rust. Keep application versions and archive format versions independent. Define any non-SQL transformations explicitly and test both runners.
4. Recognize empty databases separately from populated version-zero databases. Validate known legacy shapes before assigning a baseline. Cover the existing task details and equity opening-price upgrades. Reject unknown or newer schemas without writing. Never infer a valid current schema from version zero alone.
5. Pause writers and jobs, reserve migration access, check space and create a verified SQLite-consistent recovery copy including committed WAL data. Protect recovery files as private financial data. Abort before changing the ledger if backup or validation fails.
6. Apply pending upgrades in order. Check foreign keys, integrity, row counts, identities and financial invariants before committing the version and changes together. Roll back on failure and explain recovery. For operations that cannot run transactionally, validate a staged replacement before swapping files.
7. Test fresh installs, skipped versions, repeated launches, concurrent opens, low disk space, crash recovery, failed validation, newer databases and restore from earlier archives. Keep costly market backfills outside the blocking upgrade.

**First decision record:** map each user-owned entity to its current identity, including items embedded in JSON. Compare retaining integer keys plus `lumen_records` with UUIDv7 primary keys for new user records. Evaluate reference complexity, index size, import fidelity and migration risk. Preserve existing global IDs, revisions, tombstones and linked records under either design. Avoid changing high-volume price keys for this purpose. No primary-key rewrite is approved by this plan.

## 3.13–3.14 · Contracts and Rust foundation

- Freeze the existing React request and response behavior through `localRequest`, including path, payload, startup currency, JSON names, omissions, nulls, status codes, empty responses and errors. Capture desktop commands outside the dashboard as well. Add explicit, tested extensions for provider settings later.
- Expand [regression checks](TESTING.md) and the shared ledger replay fixtures. Run identical command sequences against independent copies of synthetic ledgers. Compare returned data, persisted effects, revisions and derived balances after restart. Investigate differences against accounting rules before accepting reference outputs. Keep any personal ledger tests local, opt-in and outside source control, CI and artifacts.
- Benchmark launch, first usable dashboard, saves, history rebuild, database size and memory against 3.11.1. Preserve cached startup with background catch-up. Test offline and slow networks. Measure before setting performance budgets.
- Implement the library, typed errors, storage transactions, migration runner and clock first. Run `cargo check` and `cargo test` per domain. Use read-only comparisons before enabling writes. Assign exactly one runtime to each write path and one scheduler per ledger. Keep dependent mutations in one transaction. Never run both writers as a comparison mechanism on a live ledger.

## 3.15–3.16 · Domain migration

| Domain | Preserve and verify |
| --- | --- |
| Accounts and holdings | Single and multi-holding accounts, classifications, archive and deletion guards, allocation buckets, stable links and account-specific navigation |
| Transactions | Date-only ordering, linked transfers, funded trades, opening positions, edits, reversals, credit-card statements and partial payments |
| Financial engine | Decimal quantities and prices, fractional shares, weighted-average basis, realized and unrealized gains, settlement rounding, complete liquidation and FX conversions |
| Projections | Daily balances, native currency, USD reference totals, dated FX, intraday charts, dirty-date invalidation, cache repair and reconciliation after late quotes |
| Tasks and Income | Occurrences, templates, reminders, automatic entries, paused and ended schedules, linking prior income, duplicate prevention and restart catch-up |
| Goals and Constellations | Contributions, account and bucket links, graph relationships, revision conflicts and saved layout |
| North Star | Monthly budgets, templates, fixed and percentage allocations, manual spending, income links and original budget currency |
| Desktop and data management | Onboarding, tour, preferences, notifications, support links, verification, optimization, destructive-action confirmations and automatic backups |

Test the existing Python 64-digit intermediate calculations and half-up cash settlement before selecting Rust numeric types. Check range, rounding and overflow explicitly. A decimal type alone does not guarantee parity. Use floating point for plotting where appropriate. Remove redundant TypeScript calculations only after the replacement supplies equivalent results to every screen.

Preserve standard and complete `.lumen` restores, supported older versions, password-protected files, streaming limits, cancellation, previews, automatic backups, local recovery and credential-store behavior. Test both directions wherever compatibility is claimed. Credentials must stay out of exports and logs.

## 3.17 · Market data and currencies

| Asset class | Default | Explicit alternative |
| --- | --- | --- |
| US equities and ETFs | Yahoo Finance with current behavior | Alpaca with provisional IEX and delayed consolidated SIP |
| Supported crypto pairs | Coinbase | Yahoo Finance |
| Foreign exchange | Frankfurter | Manual rates |
| Other assets | Manual values | No automatic change |

Offer these choices during onboarding and in Settings. Preserve existing users' source selections and cached history. Explain Yahoo's unofficial access and Alpaca's account, coverage and delay requirements. Validate access, supported symbols, intervals, earliest available dates and adjustments. Keep credentials in platform secure storage. Confirm terms for public distribution before enabling integrations.

**Provider contract.** Normalize instrument, exchange, quote currency, interval, session, bar start and end, observation time, provider, feed, adjustment basis and provisional status. Support quotes, paginated history, capabilities and explicit error types. Only send required market identifiers and request parameters. Keep account data out of market requests.

**Alpaca policy.** Each five-minute refresh requests recent IEX bars and repairs eligible SIP history. A 09:30–09:35 bar becomes eligible at 09:50 Eastern, subject to availability. Replace the matching provisional value only after validating the consolidated bar. Fill missing IEX slots, prefer confirmed SIP on retries, and never overwrite confirmed history with provisional data. Correct affected projections from the earliest changed point. Reconcile after the closing delay and on resume. If IEX has no trade, show the last known value with its timestamp and leave the actual observation missing. Yahoo keeps its existing behavior.

**Evidence and remaining checks.** The December 2026 six-ETF probe returned 1,656 of 1,656 scheduled five-minute slots from SIP. IEX returned 111 of 276 for SPMO. This supports testing the hybrid policy. The Sunday run did not establish live availability. Repeat during trading hours, compare splits and dividends on adjusted series, and expand to thinly traded instruments and several crypto pairs. Use synthetic test data in the repository.

**Intervals and scheduling.** Respect exchange holidays, daylight saving, early closes and a final post-close reconciliation. Refresh crypto independently. Pace and deduplicate calls per provider, honor rate limits, retry with backoff and repair gaps after sleep. Keep financial schedules independent of market polling. Use session-aligned hourly bars, deriving them from finer data when necessary before discarding expired observations. Test the first half hour and partial closing interval. Preserve five-minute detail for 1D, hourly coverage for 30 days and daily history indefinitely. Derive longer chart intervals from daily values.

**Switching and history.** Never switch providers on failure. Display the source and freshness. Preview missing symbols and lost coverage before switching. Stage replacement data separately, compare coverage, validate adjustment conventions and rebuild affected projections before activation. Preserve the previous source on failure or cancellation. Never rewrite purchase prices or transactions. Keep 15Y selectable and show the actual available range with a coverage notice. Preserve missing observations as null, including internal gaps. Retain earlier banking history, flag partial net worth and suppress unsupported performance comparisons.

## 3.18–4.0 · Upgrade and removal

1. Keep `app.lumen.local`, the existing application data directory, `lumen.db`, legacy path handling, signing identity and the [dedicated release feed](https://github.com/Junroll/lumen-releases). Preserve automatic launch and daily update checks, manual checks, release notes, installation consent and restart behavior. Keep signing secrets outside source control.
2. Exercise the real updater in isolated profiles using a test release destination. Cover macOS Apple Silicon and Intel, Windows x64 and Debian amd64. Test direct upgrades from 3.11.1, skipped versions, offline launch, invalid signatures, canceled installation, failed migrations and recovery. Older feed users need the documented one-time move to 3.11.1.
3. Verify user data, encrypted backups, preferences, scheduled activity and balances before and after restart. A binary rollback alone cannot undo a schema change. Test restoration of the matching backup with the compatible application before shipping.
4. Replace sidecar-specific packaging checks with native startup, write, restart, backup and update checks. Remove Python, PyInstaller, the pipe, browser transport, Docker, obsolete workflows and unused dependencies only after parity. Test the resulting installers on clean machines and document the native development process.
5. Promote a verified release to `main` only when authorized. Preserve the baseline commit for recovery. Moving a source repository requires separate workflow secret setup and an end-to-end update test.

### Wrap-up checklist before publishing 4.0

A push to `main` runs CI only. Complete these checks before manually running **Publish Lumen**. See [release safeguards](UPDATES.md).

- [ ] Verify the protected `production` environment allows only `main`. In a trusted, non-publishing check using the environment secrets, sign a disposable fixture with the original key and password and verify it against the existing updater public key. Keep secrets out of logs and artifacts.
- [ ] Check the release token's expiry, repository scope and Contents write permission for `Junroll/lumen-releases`. Verify access without publishing. A successful read alone does not prove write access.
- [ ] After confirming the protected copies, remove duplicate repository and inherited secret grants. Retain the original offline signing files. From a trusted `main` checkout run `npm run updates:setup` in `src/frontend`. This audit checks scope and the public key, not secret values.
- [ ] Set the `production` environment variable `LUMEN_PRODUCTION_READY=true` only after verification. Obtain explicit release approval before publishing. Verify the signed feed and an actual upgrade on a disposable profile afterward.

## 4.1 and beyond

Reuse React and the Rust core on iOS and Android. Build platform adapters for sandboxed storage, key management, import/export, permissions, lifecycle, notifications and distribution. Test touch navigation, accessibility, time zones, interrupted writes and background limits. Refresh stale data on resume and reconcile missed schedules exactly once. Do not promise five-minute background execution on mobile.

**Private boundary.** The open-source Local repository contains no Sync implementation, account requirement, billing logic, hosted market archive or cloud credentials. Keep generic identity, revision and backup support independently useful offline. The future private distribution can reuse the public core and UI to offer Local and Sync modes in one app. Pairing, authentication, permissions, conflict resolution, subscriptions, licensed market redistribution and release-channel design belong to the private project. Verify that a Local update cannot overwrite a private distribution or vice versa.

## Working references

[Current implementation](ARCHITECTURE.md) · [Setup and data recovery](README.md) · [Regression checks](TESTING.md) · [Release process](UPDATES.md) · [Shipped changes](CHANGELOG.md)
