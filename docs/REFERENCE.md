# 3.13 reference contracts

[Inventory](RETIREMENT.md) · [Run the tests](TESTING.md#phase-2-reference-contracts) · [Identity evidence](IDENTITY_EVIDENCE.md)

Scope is Python-backed 3.11.1 on lumen-dev at 9714ff5, with schema 1 and v2 archives. These results describe the development branch after 1C. They do not certify an installed production binary. Earlier behavior in the 1B report predates startup validation.

## Replaying the portable case

[reference.json](../tests/reference.json) contains inputs and independently reviewed outputs. [reference_cases.py](../src/backend/tests/reference_cases.py) is the Python adapter. A future runner can consume the JSON directly in-process.

1. Start each pass on a separate empty ledger, local owner 1 created on first write. Freeze 31 January 2026 at noon New York. Supply the fixture orbitId on schedule creation. Use fresh stable IDs and pair IDs, comparing exact values within each ledger. Other generated IDs must not determine ordering.
2. Each step is `[suffix, JSON object, HTTP status, response JSON]`. POST under `/api/dashboard` or call its typed equivalent. Retain integer IDs, string tags, object keys, missing properties, explicit nulls and array order. Every rejection must leave all tables unchanged. Before the first step verify empty state, method errors, invalid keys and empty 204 polling.
3. At the successful transfer, check balances and both linked legs. Inject the acknowledgement tuple (entity, local key, revision) as test data. Both legs advance from creation revision 1 to 2 on link assignment and 3 on deletion. The two tombstone tuples give entity, local key, revision, deleted and acknowledged revision. Both old identities must remain distinct from the live replacements at 3 and 4.
4. Compare orderedRows (transaction ID, holding ID, side, stored quantity text) by date then ID. The income path converts through a floating amount, hence `50.0`. Compare visible events (key, account index, label, amount) separately in wire order. Compare account tags, holding parents, target bucket, graph pointer, task destination, orbit receipt and planner income binding. A matching row count cannot prove these links.
5. Force history with no market quotes. Expect the first gap on January 29 and no partial publication. Inject quote (symbol, day, daily close) and rebuild. Check completed days only. Reopen through the real startup runner with fresh connections. Retry due income, then export, confirm deletion, restore and reopen in complete and standard order. Standard needs the quote again. Both preserve FX, preferences in the archive, mappings, exact links, acknowledgements and tombstones. Webview application of restored preferences is a separate boundary.
6. [test_reference.py](../src/backend/tests/test_reference.py) repeats the sequence in two processes, verifies disjoint record IDs, compares full dashboard results and compares tracking tuples without random bits across ledgers. Exact IDs are checked across reopens and restores within each ledger. Never sort UI arrays to make a comparison pass. A one-cent perturbation must fail. [Migration controls](../src/backend/tests/test_migrations.py) also substitute a wrong but live goal. Review accounting and intent before updating any expectation.

**Independent arithmetic.** Opening USD 500 plus CAD 10 at CAD 2 per USD gives 505. USD 25 sent for CAD 50 gives native balances 475 and 60. Reversal restores 500 and 10. The backdated deposit adds 1 unallocated and 6 for Trip, bringing USD worth to 512 before the trade. A 10 withdrawal from Trip fails even though the bank has funds. A half share at 20.01 costs 10.005 before half-up settlement of 10.01. At a 24 close the position is 12, giving 512 − 10.01 + 12 = 513.99 on both remaining completed days. January 31 pay adds 50 once, leaving 546.99 checking and a February 28 successor. Use [ledger-replay.json](../tests/ledger-replay.json) for the shared partial sale, realization, closing and reopening calculations.

## JSON comparison rules

The [test-only comparison](../src/backend/tests/reference_json.py) walks decoded JSON recursively. Check the JSON type before equality at every path. Booleans are distinct from numbers in both directions. Compare finite numbers exactly at decoded precision, so `2` equals `2.0`. Keep integers intact even beyond binary64 precision. Reject NaN and infinities. Objects require the same keys in any order. Arrays require the same order and length. A missing key, `null`, `""` and `"null"` are four distinct cases. Errors identify the path and both observed and expected types and values.

Use these rules for full response bodies, selected event and financial fields, planner state, restored preferences, pipe reads, restart snapshots and independent replays. Projections check only the named fields. HTTP status, strict envelope types, decimal arithmetic, SQLite rows and identity checks remain separate. This comparison operates after decoding and cannot recover precision already lost while parsing a fractional token.

At [f45fffc](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/f45fffccc4fe988f88eda5ea52a0c486b2e572b9), replacing `ok: true` with `ok: 1` after dispatch passed for either rates response and both together. [Replay tests](../src/backend/tests/test_reference.py) now require the precise `$.ok` mismatch at step 3 (import) and step 4 (cached read) independently. [Focused cases](../src/backend/tests/test_reference_json.py) cover nested scalar swaps, missing values, array changes, non-finite numbers, large integers, object order and numeric equivalence. The one-cent replay control must fail at the intended daily total. Run from src/backend with `uv run --locked python -m pytest -W error tests/test_reference_json.py tests/test_reference.py`.

## Coverage and limits

| Responsibility | Executable evidence | Still open |
| --- | --- | --- |
| UI and transport | [Node reference](../src/frontend/tests/reference.test.js) runs transpiled api.request, transact, localRequest, planner, FX, Automatic, transfer, picker, startup and updater senders. VM fakes imports, DOM, fetch and invoke. Checks no-store GET, JSON POST, encoding, missing/null/empty/literal null, startup currency, status, validation detail and fallback errors. [Navigation](../src/frontend/tests/navigation.test.js) covers Bubbles and known null ticker repair. | The fixture supplies many payloads at request entry. Only representative form and controller interactions run. Unknown saved tags after replacement, real Cocoa Escape, dialogs and signed updates still need platform checks. |
| Desktop and HTTP | The adapter exercises dispatch with ASGI in-process and uses TestClient sessions for lifecycle checks and public routes. OpenAPI counts and dashboard registration are checked. [Source sidecar](../src/backend/tests/reference_bench.py) additionally sends actual newline messages, startup currency CAD and invalid cad fallback, automatic status, folder and download errors, reads, writes and shutdown on isolated Lab and production identities. | The source process uses injected frozen identity, no Tauri or PyInstaller. No network server, public client census, external updater calls or real vault. Follow [installed checks](TESTING.md#phase-0a-acceptance). |
| Accounts, postings, projection and FX | Shared replay, portable case, [API](../src/backend/tests/test_api.py), [Unallocated](../src/backend/tests/test_unallocated.py), [snapshots](../src/backend/tests/test_snapshots.py), [portfolio](../src/backend/tests/test_portfolio.py) and [market cache](../src/backend/tests/test_market_cache.py) cover linked legs, basis, card rollback, date order, stale publication, missing rates, cutoff, intraday and cache behavior. | Numeric range, overflow and precision beyond examples, lifetime cache scale, real providers, conflicts and writer safety. |
| Planning and preferences | Portable case plus API goal contributions, aggregate links, stale graph and task revisions, template and concurrent completion, leap catch-up, planner conflicts and preference filtering. [Frontend tests](../src/frontend/tests) cover preferences, income, calendar and planner saves. | Multi-process schedule ownership, ledger replacement epochs and recovery of lost intent. Preserve older goal metrics and NULL-detail tasks while supported. |
| Backup and migration | [Data](../src/backend/tests/test_data.py), [portable](../src/backend/tests/test_storage.py), [pinned writers](../src/backend/tests/pinned_upgrades.py), migration suite and reference case cover old formats, cancellation, protected streams, identity and recovery. | Native vault, policy vs ledger commit failures, old installed variants, OS locks and end-to-end rollback. Standard recovery intentionally requires cache reconstruction. |

## Writer blockers

Each named probe uses a new temporary file and the real application handlers. Exit 42 marks only a specifically recognized unsafe result. Pytest reports it as XFAIL. A safe result passes, an unrecognized outcome or setup exception fails. Do not teach a replacement to reproduce these outcomes. Revisit these probes when versioning requests. The public operations below are reachable through HTTP only. The desktop queue serializes pipe requests. Concurrent HTTP interleavings do not establish simultaneous native UI calls.

| Probe | Observed outcome | Correct behavior and owner |
| --- | --- | --- |
| delete | Replaying t2 deletion after numeric reuse and reopen erased the new 11 deposit. | 3.14–15 bind destructive commands to stable object, revision and ledger generation. Keep 511. |
| annotation | Public deletion and 77 deposit inherited Gift, source and note. | 3.15 atomically clear annotations across all entry points. Show an ordinary deposit. |
| payment | Public deletion of the hidden withdrawal let a new deposit disappear from history. Dashboard payment reversal then removed it, leaving 500. | 3.15 reject the bypass or protect the unrelated deposit and retain 577. Verify reciprocal identity and posting fields. Tested before reopening, without assuming the damaged intermediate passes 1C. |
| orphan | Public funded equity creation then dashboard reversal left a zero-child single parent. GET returned 500. | 3.15 refuse or remove the dependent parent safely, retain both balances on refusal or restore cash on reversal. |
| split, reparent | Public group split and moving a standalone equity each stranded a goal tag absent from visible accounts. | 3.15–16 guard both moves or require explicit rebinding. Do not silently select another account. |
| graph | Public goal removal followed by number reuse redirected the original node. | 3.16 block or detach atomically as dashboard deletion does. |
| milestone | Evaluating successive 50% goals suppressed the second alert even after dashboard deletion. | 3.16 deduplicate within one goal identity and preserve historical alerts. |
| retry | Reissuing a successful 11 deposit after assumed lost reply and restart produced 522. | 3.14–15 persist an intent key with the write and recover its result. Preserve intentional identical deposits. Existing payloads cannot distinguish the two intentions. |
| settings | Paused a deposit after reading unreserved settings. A concurrent planner save returned revision 1, visible before release. Deposit returned success with cash 501. After reopen the entire month was gone and revision was 0. | 3.14 serialize before reading state or detect the conflict and retry safely. Retain the month and every acknowledged posting. The test uses an event barrier, with no sleep-based race. |

## Measurements

Run [the drill](TESTING.md#phase-2-reference-contracts) on Linux x86-64. Sample host reported AMD EPYC 9V74, CPython 3.12.16, SQLite 3.55.0, Node 24.24.0. Each trial creates a new synthetic SQLite ledger with 2 accounts, 3 holdings, 2 initial postings, 10,000 daily equity prices (10 symbols × 1,000 dates, one held) and 365 completed days. Rebuilds run before the provider experiment. The first forced rebuild populates empty projections and the next two replace them. File size after rebuilding was 1,753,088 bytes. No cold disk flush, upgrade, large private ledger or installer is implied.

| Median in ms unless noted | Offline | Delayed |
| --- | ---: | ---: |
| Fresh process to decoded first dashboard | 1,094.92 | 1,067.61 |
| Warm full dashboard | 27.52 | 32.22 |
| Deposit to acknowledgement | 9.82 | 13.55 |
| Cached read while market provider held | — | 39.62 |
| Initial history rebuild | 135.49 | 136.30 |
| Repeat full rebuild | 44.88 | 54.64 |
| Child peak RSS in KiB | 78,028 | 78,496 |

Three new source Lab processes per condition. Warm read and save entries are medians of three per-process medians over five alternating reads and one-dollar deposits. Peak RSS uses Linux VmHWM before shutdown. Spawn timing includes imports and harness setup. Internal import markers undercount because doubles are installed before desktop.serve. FX is offline in both trials. The market adapter raises offline or waits for an explicit release then returns no new bars. Each delayed read returned the entire unchanged first response before release. Startup refresh begins after the first response, so launch differences here are sample variation. Cron and debounced writes are disabled. Timings have no pass thresholds.

**Browser readiness.** Headless Chromium 143.0.7499.0 via Playwright 1.62.0 loaded the actual Vite build with all requests intercepted locally and the synthetic dashboard reply precomputed. First navigation to the next frame with navigation logo, visible Overview hero and launch cover removed took 265.9 ms. Reloads took 151.1, 196.2 and 141.3 ms. The application ledger-to-view measure was 140.7 ms initially and 38.2, 46.2 and 36.5 ms on reload. Verified the hero showed 524 and no page exceptions. Routing disables the HTTP cache. This measures a rendered browser screen, excluding real service latency. Do not add it to the source process measurement. Installed Tauri launch, native memory and update/restore readiness on each target remain unmeasured.

## Handoff to 3.14

Ready for isolated read-only comparison and foundation design. Preserve immutable migrations and original tracking identities. Require a single reserved writer, typed failure handling, recovery and reference equivalence before activating writes. Separately validate UUID storage, ordering, restore generation and lifetime market indexes. No runtime retirement follows from this baseline.

## Phase 3A snapshot comparison

The [test adapter](../src/backend/tests/core_reference.py) calls the same supported replay in a fresh, offline child. Its optional checkpoints follow the acknowledged transfer, reversal and final restored state. Each waits for all connections to return, disposes the engine and verifies rollback format and absent sidecars before copying. After child exit, Python projects one copy via SQLite and the [Rust integration target](../src/lumen-core/tests/projection.rs) reads another twice. Both files and the directory inventory must stay unchanged.

- Accounts expose numeric ID, owner and portfolio flag. Holdings expose ID, parent account, owner, category and liability flag. Both lists use numeric ID order.
- Transactions expose ID, holding, date, side, exact shares and price text, and nullable pair ID. Date then numeric ID places backdated 5 before 3 and 4. The transfer links holdings 1 and 2. Reversal removes both legs. The new half-share buy belongs to holding 4 and its funding withdrawal to holding 1.
- For these three entities compare every record ID, local key, revision, deletion flag and acknowledged revision. Order by entity, local key, deletion flag, revision, acknowledgement and finally record ID for otherwise tied rows. That last tie-break carries no chronology. Each old leg moves from revision 2 to a revision-3 tombstone with its original ID and acknowledgement. New live keys 3 and 4 have distinct IDs at revision 1.

Use the [strict comparison](#json-comparison-rules) before any substitution, including on reopen. Independently check ordered rows, parents, pair membership and history against the labelled case. Across two fresh ledgers require disjoint generated record and pair IDs. Replace only these random values by first-occurrence numbers across the three checkpoints, preserving repetitions and array order. Compare the complete resulting projections. Controls perturb the projected quantity, existing account parent, existing funding holding, same-day order and boolean type. Equivalent numbers and reordered object keys must still pass.

A wrong but existing parent can be structurally legal. The labelled comparison supplies evidence unavailable from the file alone. This proves persisted facts in this fixture only. The Python replay still owns every command, balance, archive and history assertion. Rust does no decimal arithmetic or archive parsing. See [run instructions](TESTING.md#phase-3a-reader) and [writer blockers](#writer-blockers).

### Phase 3A reader compatibility

The [drill](../src/backend/tests/core_reference.py) also runs two isolated [Python cases](../src/backend/tests/reference_cases.py). Each checks the real startup validator before the child closes. The Rust target reads separate closed copies. File bytes and directory entries must survive accepted and rejected reads.

- **Signed zero market prices.** On [fa157c2](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/fa157c2f5322084cc6b68b5f2baf2ded1e4f1d57), the retained `POST /api/transactions/` accepted a half-share TEST buy at `-0.00` with HTTP 201. Python reopened it and Rust returned `Malformed`. The [binding](../src/backend/app/models/transaction.py) writes `str(Decimal(...))`. Preserve `-0.00`, `-0` and `-0E-12` exactly. The [reader](../src/lumen-core/src/model.rs) validates exponent syntax separately and inspects only mantissa digits for zero. It permits zero prices only on market trades. Quantities remain positive. Even `-1E-9999` is negative. This tests the HTTP endpoint independently of dashboard form constraints. Full cash price validation and financial arithmetic remain outside this slice.
- **Holdings without transactions.** At the same revision Rust accepted `BOGUS` and an empty category in place of `VEHICLE` despite [Python validation](../src/backend/app/migrations/validation.py) rejecting both. Check every holding before traversing trades. SQLAlchemy stores the [LedgerItemType](../src/backend/app/models/ledger.py) member names, which match the enum values. Compare all 12 names in both directions with the Rust list and read actual ORM rows for every category. Sort only the membership lists. A category change requires reviewing both readers. The standalone [Rust tests](../src/lumen-core/src/storage/tests.rs) need no Python.

## Phase 3B.1 planner comparison

The [fixture child](../src/backend/tests/planner_cases.py) starts in a disposable home and working directory. It builds independent pre-version layouts with [legacy_writer](../src/backend/tests/legacy_writer.py). Each closed source has separate Python and Rust copies. Python calls recognition directly and records the actual history.apply sequence using a recorder with no SQLite connection. The transform calls classification.planned on the read-only copy. The [driver](../src/backend/tests/planner_reference.py) compares both fresh Rust passes with the strict JSON rules above. It checks directory contents, complete file digests, sidecars and version bytes. The five negative controls must fail at the changed statement, ordering, duplicate seed, classification or version field.

| Ordinary drill | Expected results |
| --- | --- |
| 130 schema comparisons | 2 initializations, 7 baselines, 12 upgrades, 70 current, 37 malformed and 2 unsupported versions. Includes both nine-way column matrices, complete feature prefixes, receipt variants and altered catalogs. |
| 6 file-policy cases | Missing, zero bytes, bad header, orphan WAL, interrupted journal and mixed sidecars. These refusals use labelled expectations without opening unsafe inputs in Python. |
| 64 cash data checks within the current cases | 24 accepted with original spelling and 40 refused by both the Python validator and Rust reader. Every one still has an empty schema plan. |
| 31 labelled accounts | 27 predicted changes and 4 unchanged in each populated v0 example. Check aliases, spaces, liability, name boundaries, market priority and lowest holding ID. The same v1 rows require no transform. |

The [full-history option](TESTING.md#phase-3b1-planner) adds four direct writer snapshots. Alpha.4 is refused, 3.5.0 and 3.5.2 need missing market objects, and de44c7a needs baselining. Historical archive restore and recovery use the separate pinned drill.

At f329e85 the Rust reader accepted a checking deposit priced at 2. The [cash check](../src/lumen-core/src/model.rs) now requires exactly one for checking and savings, on deposits and withdrawals. It locates the sole nonzero digit and checks its decimal position against a checked exponent. No rounding or exponent expansion occurs. The drill covers ASCII decimal and exponent forms, tiny deviations, signed zero, oversized exponents and malformed input. General Decimal parsing, full book validation and [writer blockers](#writer-blockers) remain separate work.
