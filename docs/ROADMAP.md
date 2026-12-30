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
| 3.12.0 | Audit, identity decision and versioned upgrades | Supported existing ledgers upgrade safely, interrupted upgrades recover, repeat startup makes no changes |
| 3.13.0 | Reference results and contract tests | Repeatable fixtures cover financial outputs, mutations, errors, backups and desktop startup |
| 3.14.0 | Rust core, SQLite and identity integration | Compare isolated data and preserve links across separate histories under [ADR 007](decisions/007-rust-ledger.md) |
| 3.15.0 | Accounts, transactions, valuation and history | Replayed balances, cost basis, reversals and charts agree with reviewed expected results |
| 3.16.0 | Remaining domains and recovery | Feature workflows, scheduled operations and archive round trips pass against Rust |
| 3.17.0 | Provider choice and market history | Feed reconciliation, provider rebuilds, offline use and graph behavior pass |
| 3.18.0 | Complete native integration | Signed upgrades from 3.11.1, cold launches and restore tests pass on each desktop target |
| 4.0.0 | Rust-only desktop release | Clean installation and upgrade work without Python, Docker or a local HTTP service |
| 4.1.0 | Mobile targets | iOS and Android device tests cover local persistence, recovery, foreground refresh and responsive UI |

## Phase 0A · Distribution and development isolation

Use [Lumen Lab](DEVELOPMENT.md) on lumen-dev. See [release isolation](decisions/004-release.md) for the decision and [distribution](UPDATES.md) for procedures.

## Phase 0B · Engineering governance

Follow the [working guide](../AGENTS.md), record decisions in the [index](decisions/README.md) and maintain [progress and evidence](MIGRATION_STATUS.md). The [upgrade policy](MIGRATIONS.md) defines the requirements for 1C.

## 3.12 · Audit and migrations

1. **1A · Read-only audit.** Inventory schema, relationships, indexes, triggers, settings JSON, compatibility paths, exports, scheduled jobs, contracts and all readers and writers. Document each source of truth, tracking coverage, duplicate calculations and possible dead code. Record evidence and uncertainties without removing code or changing data.
2. **1B · Database identity.** The [identity experiments](IDENTITY_EVIDENCE.md) informed [ADR 002](decisions/002-identity.md). [ADR 006](decisions/006-uuid.md) supersedes its key choice. Validate embedded links and storage costs before any separate conversion.
3. **1C · Migration implementation.** Build the Python runner and immutable Python history under the [upgrade policy](MIGRATIONS.md). Prove recognition, ordered upgrades, failure recovery, archive compatibility and repeat startup. Keep it for historical comparison at 3.14.

During subsequent feature changes, extend strict TypeScript checks, move direct DOM bindings into component lifecycles and split large modules along tested boundaries.

## 3.13–3.14 · Contracts and Rust foundation

- Phase 2 (3.13) established the [responsibility inventory](RETIREMENT.md), [reference cases and measurements](REFERENCE.md) and [writer blockers](REFERENCE.md#writer-blockers). Use them for 3.14 comparisons and revisit the [retirement audit](#repository-hygiene-and-retirement-audit) at each cutover.
- **Phase 3A** added a standalone [read-only model](ARCHITECTURE.md#standalone-snapshot-reader) and [comparison](REFERENCE.md#phase-3a-snapshot-comparison) for closed synthetic schema-1 snapshots. Python still owns live storage. Next prove recognition and validation against the Python history in isolation. Writer reservation, migration execution, recovery, retry safety, numeric parity and [UUID evidence](decisions/006-uuid.md) remain separate gates.
- Freeze the existing React request and response behavior through `localRequest`, including path, payload, startup currency, JSON names, omissions, nulls, status codes, empty responses and errors. Capture desktop commands outside the dashboard as well. Add explicit, tested extensions for provider settings later.
- Expand [regression checks](TESTING.md) and the shared ledger replay fixtures. Run identical command sequences against independent copies of synthetic ledgers. Compare returned data, persisted effects, revisions and derived balances after restart. Investigate differences against accounting rules before accepting reference outputs. Use isolated fixtures only. Never test on a live ledger.
- Benchmark launch, first usable dashboard, saves, history rebuild, database size and memory against 3.11.1. Preserve cached startup with background catch-up. Test offline and slow networks. Measure before setting performance budgets.
- Implement the library, typed errors, storage transactions, migration runner and clock first. Run `cargo check` and `cargo test` per domain. Use read-only comparisons before enabling writes. Assign exactly one runtime to each write path and one scheduler per ledger. Keep dependent mutations in one transaction. Never run both writers as a comparison mechanism on a live ledger.

## 3.15–3.16 · Domain migration

For each migrated domain, update the inventory and retire superseded implementations once their replacement passes parity and all remaining callers have moved. Keep shared infrastructure until its last consumer has migrated.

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
2. Exercise the real updater in isolated profiles using a test release destination. Cover macOS Apple Silicon and Intel, Windows x64 and Debian amd64. Test explicit private transition from 3.11.1 with the Python profile preserved, no automatic adoption or blank replacement, skipped versions, offline launch, invalid signatures, canceled installation, failed migrations and recovery. Older feed users need the documented one-time move to 3.11.1.
3. Verify user data, encrypted backups, preferences, scheduled activity and balances before and after restart. A binary rollback alone cannot undo a schema change. Test restoration of the matching backup with the compatible application before shipping.
4. Replace sidecar-specific packaging checks with native startup, write, restart, backup and update checks. Remove Python, PyInstaller, the pipe, browser transport, Docker, obsolete workflows and unused dependencies only after parity. Test the resulting installers on clean machines and document the native development process.
5. Promote a verified release to `main` only when authorized. Preserve the baseline commit for recovery. Moving a source repository requires separate workflow secret setup and an end-to-end update test.

### Repository hygiene and retirement audit

1. **3.13 inventory.** Classify behavior as active, compatibility, transitional or obsolete. Record its callers, evidence, tests and retirement conditions. Keep uncertain candidates open. Check dynamic registration, jobs, older imports, external API consumers, build scripts and both editions before concluding a path is unused. Separate fixture generation from runtime use.
2. **During migration.** Verify replacement behavior on isolated data, including persisted effects and restart. Record the replacement or intentional retirement and supporting tests with each removal. Keep historical migrations, readers and recovery fixtures needed for supported upgrades.
3. **Before 4.0.** Recheck the entire tracked tree against the final native builds. Cover unused modules, functions, imports, dependencies, React components, styles, assets, commands, routes, duplicated rules, database objects, configuration, workflows, documentation, tests and temporary scaffolding. Review query plans before dropping indexes. Use versioned migrations for schema changes. Document retained exceptions and unresolved risks.

### Wrap-up checklist before publishing 4.0

A push to `main` runs CI only. Complete these checks before manually running **Publish Lumen**. See [release safeguards](UPDATES.md).

- [ ] Complete the [repository hygiene and retirement audit](#repository-hygiene-and-retirement-audit). Record the full regression results and verify clean native installs and upgrades on every supported desktop target after cleanup.
- [ ] Verify the protected `production` environment allows only `main`. In a trusted, non-publishing check using the environment secrets, sign a disposable fixture with the original key and password and verify it against the existing updater public key. Keep secrets out of logs and artifacts.
- [ ] Check the release token's expiry, repository scope and Contents write permission for `Junroll/lumen-releases`. Verify access without publishing. A successful read alone does not prove write access.
- [ ] After confirming the protected copies, remove duplicate repository and inherited secret grants. Retain the original offline signing files. From a trusted `main` checkout run `npm run updates:setup` in `src/frontend`. This audit checks scope and the public key, not secret values.
- [ ] Set the `production` environment variable `LUMEN_PRODUCTION_READY=true` only after verification. Obtain explicit release approval before publishing. Verify the signed feed and an actual upgrade on a disposable profile afterward.

## 4.1 and beyond

Reuse React and the Rust core on iOS and Android. Build platform adapters for sandboxed storage, key management, import/export, permissions, lifecycle, notifications and distribution. Test touch navigation, accessibility, time zones, interrupted writes and background limits. Refresh stale data on resume and reconcile missed schedules exactly once. Do not promise five-minute background execution on mobile.

**Private boundary.** The open-source Local repository contains no Sync implementation, account requirement, billing logic, hosted market archive or cloud credentials. Keep generic identity, revision and backup support independently useful offline. The future private distribution can reuse the public core and UI to offer Local and Sync modes in one app. Pairing, authentication, permissions, conflict resolution, subscriptions, licensed market redistribution and release-channel design belong to the private project. Verify that a Local update cannot overwrite a private distribution or vice versa.

## Working references

[Current implementation](ARCHITECTURE.md) · [Setup and data recovery](README.md) · [Regression checks](TESTING.md) · [Release process](UPDATES.md) · [Shipped changes](CHANGELOG.md)
