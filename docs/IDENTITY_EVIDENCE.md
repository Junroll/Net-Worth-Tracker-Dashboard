# Ledger identity evidence

**28 December 2026 · [3.11.1 source](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/tree/f0198a8222f57ede157810923f59d228b952d854) · [ADR 002](decisions/002-identity.md)**

Phase 1A inventoried source without execution. Phase 1B used the same revision in disposable directories. All 117 existing backend tests passed locally. Additional characterization cases below deliberately reproduce failures outside that suite. There was no installed app, real data, scheduler, live provider or hosted service in the experiment.

## What the code owns

[Startup](../src/backend/app/storage.py) created 18 tables, 25 indexes and 42 triggers on a fresh SQLite 3.55.0 file with user_version 0. [Tracking](../src/backend/app/services/change_tracking.py) and [projection invalidation](../src/backend/app/migrations/sql/001.sql) each supplied 21 triggers. Tracking generates random 16-byte IDs as hex, starts revision 1 and acknowledgement 0, increments on SQL updates and on tombstoning. Only live (entity, local_id) pairs are unique. Holdings exclude price-only updates, market value alone, owner alone and timestamps alone. Attribute changes can still count. No ordinary acknowledgement advancement writer was found. Dirty generations, goal and graph versions, task details and planner revisions serve different purposes.

[Models](../src/backend/app/models) use nullable owner FKs on accounts, holdings, goals, tasks and settings. The unique settings owner index permits multiple NULLs. Transactions inherit ownership through their required holding FK with delete cascade. The map uses the owner as its PK. Local writes assume user 1. Validate that assumption before transforming any data.

| Link family | Source and meaning |
| --- | --- |
| Accounts and holdings | [Groups](../src/backend/app/services/dashboard.py) expose portfolio `a12` by account and single `i7` by holding. Holdings require an account. Settings under these tags include opening, inclusion, closure, review, APY and bucket data. `i7:3` needs bucket 3 on that single. Moves and signed transaction parts use local bucket numbers, with zero unallocated. |
| Postings | [Trade service](../src/backend/app/services/transactions.py) pairs two distinct records with a shared non-unique `link_id`. [Postings](../src/backend/app/services/postings.py) address `t41` with settings at `tx41`. [Manual events](../src/backend/app/services/balance_events.py) use m-prefixed keys, statement references and reciprocal cashTx, funding and hidden fields. A payment reversal must identify the original withdrawal. |
| Goals and graphs | [Goal links](../src/backend/app/services/goal_tracking.py) include groups and buckets. One plain i-link mirrors to linked_item_id. Contributions belong to the goal. [Maps](../src/backend/app/services/constellations.py) store goalId, node IDs, parent edges, path positions, archives and free coordinates. Only the goal pointer crosses into the goal table. |
| Tasks and settings | [Task](../src/backend/app/services/tasks.py) asset_id can mirror a holding alongside details.account and other. Templates and occurrences share the table. [Income](../src/backend/app/services/income_schedules.py) uses incomeId, retained on receipts as orbitId and in monthly and template [plans](../src/backend/app/services/planner.py) as orbit. A deleted schedule can leave historical tokens. Never reactivate a deposit from a receipt. |
| Local and derived | [Alerts](../src/backend/app/services/alert_engine.py) interpret asset_id by type. Daily account_key, quote IDs, FX dates and maintenance counters have their own scopes. [Navigation](../src/frontend/src/ui/app.tsx) maps account keys to array positions. Event id and other are transient indices. A saved hash can resolve differently after reuse. The literal null investment route repair requires a known symbol. |

## Reproduced in isolated application code

[Desktop dispatch](../src/backend/desktop.py) restricts the [React client](../src/frontend/src/ui/api.tsx) to dashboard paths for ledger operations. The public HTTP routes below are registered separately. A route result establishes backend reachability. UI actions were traced in source, with route and go run separately under Node stubs.

| Synthetic action | Observed result and required regression |
| --- | --- |
| Seed checking 500 with transaction 40. Create, annotate and delete maximum 41 twice via dashboard. Create 41 again, classify as Gift, remove via [public API](../src/backend/app/routes/transactions.py), then post a plain 77 deposit there. | Before reuse the archive fails staging. After reuse it restores and reopens with balance 577 and the prior Gift, source and note on a different record. Three tombstones survive. Dashboard deletion cleared the tag in the control. Reject stale commands too. Replaying an old dashboard delete after reuse erased a new 11 deposit in a sequential two-client simulation. |
| Delete a 10 card payment's hidden withdrawal via public HTTP and reuse 41 on the same bank for a 77 deposit. Restore and delete the original m-event via dashboard. | The deposit was invisible. Deleting the payment removed the deposit, leaving 500 instead of 577. Require reciprocal stable identity, type, date and amount, or refuse. The initial bypass used the HTTP-only transaction route. |
| Create a funded standalone equity via [ledger API](../src/backend/app/services/ledger.py). Reverse its only trade through either route and either leg. | Both legs vanished and cash returned. An empty single parent remained, dashboard GET returned 500 on reopen and small archive staging failed. The visible trade is deletable via the [drawer](../src/frontend/src/ui/views.tsx) given this starting state. Mirror-leg commands were direct probes. Grouped controls reopened successfully, though public reversal left a note. |
| Link a portfolio to a goal, milestone and task. Remove the task after both deletion guards block. Split via [public account deletion](../src/backend/app/routes/account.py), or move a standalone holding into a portfolio. | Split left a stale a-link and staging failed. Reparent retained i1 in a goal when only a2 remained visible. Staging accepted it. Guard or explicitly rebind with the owner's intent. |
| Delete a bound goal via [public HTTP](../src/backend/app/routes/goals.py) and reuse goal 1. Compare dashboard deletion. | Restored graph targeted the new goal. Dashboard detach correctly yielded null. Separately, evaluating two successive 50% goals with reused ID suppressed the second milestone even after dashboard deletion. Invalidate derived associations. |
| Damage synthetic rows directly. | A missing mapping failed internal portable export and file staging but startup generated a different identity. Staging accepted a missing bucket, broken pair, excessive acknowledgement, NULL goal owner invisible in dashboard and a wrong live goal. The independent goal-title oracle caught the last case despite clean foreign keys. No general recovery of original intent follows from a matching number. |

## Preservation results

Two ledgers shared sparse integers with disjoint stable IDs. Both v2 modes preserved 22 mappings including two tombstones, nonzero acknowledgements, links, settings and FX through [staging](../src/backend/app/services/archive.py), [replacement and recovery](../src/backend/app/services/backups.py). Standard omitted alerts, market series and daily projections. Complete retained them. Neither carried market receipts or maintenance log. An exception before commit rolled back the destination ledger. Reset cleared ledger and tracking. Reopens, integrity and foreign keys passed on the valid fixtures.

[Internal portable transfer](../src/backend/app/services/portable.py) rekeyed i7 → i1, a12 → a2 and t41 → t2. Cash 497, basis 10 on 0.125 shares, debt 35, five visible events, goal contributions, schedule links, graph and unrelated ID-like text survived. It drops device settings including the evaluation date, resets acknowledgements and gives tombstones negative local numbers. Duplicate IDs, dangling holdings, a second owner map and nonempty destinations were rejected. Missing task account fell back to asset_id, explicit null and empty survived, literal "null" failed. Older writers generated synthetic [3.5.0](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/13cc6c711918659707abc12da4ab760fa870ea54) and [3.5.2](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/0ea6a037b1375b676d4516518a6baf7d9b6017b4) files in both modes. All four restored. [Alpha.4](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/1ead180157d085c00ee09124309a6bb363009413) internal transfer preserved the merged tracking tombstone. First reopen classified a synthesized parent as Checking and advanced its revision to 2.

## Cost and limits

Two scratch stores used the same typed stable links, aliases and history. Both retained decoded fixtures, rejected invalid dependencies and recovered after exception and process exit mid-write. Both could retain already misdirected references. These simulations do not implement a production converter.

Linux x86-64, Python 3.12.16, SQLite 3.55.0, seed 410712, 4096-byte pages, WAL FULL. One warm-up and three measured trials per layout. Matched subsets with 10 accounts, 40 holdings, linked pairs, annotations, tracking, FK and secondary indexes. Half the transaction identities used legacy random bits and half simulated v7 bits. B used binary WITHOUT ROWID keys with numeric aliases. A used integers and hex tracking. Price history was separate and identical at 16,846,848 bytes for 100,000 bars.

| Transactions | Compacted A / B bytes | Index A / B bytes | Median 1,000 stable reads A / B | Median grouped join A / B |
| --- | --- | --- | --- | --- |
| 1,000 | 380,928 / 421,888 | 176,128 / 200,704 | 3.32 / 3.22 ms | 0.82 / 0.86 ms |
| 100,000 | 30,748,672 / 35,008,512 | 13,541,376 / 16,367,616 | 11.18 / 5.46 ms | 45.82 / 174.97 ms |

B saved mapping space and improved large direct reads but grew the compact stress file 13.9%. The stress join ranged 41–51 ms for A and 169–202 ms for B. Small timings overlapped. This is a storage comparison, without full ORM, dirty workers, UI, encryption or native hardware. Compatibility and recoverability drive the decision.

## Remaining work

- **1C** implemented the [startup and recovery checklist](MIGRATIONS.md#identity-checklist-for-phase-1c). An uncorroborated historical reference can still be wrong. Historical samples do not prove all installed variants.
- **3.13–3.14** must freeze the above counterexamples and test stale clients, settings read-modify-write races, multiple processes, write ownership, restore epochs and lost replies. A shell mutex covers one process only.
- **3.15** owns posting and parent cleanup, guards, replay order, retry deduplication, fractional and half-cent parity, foreign funding and projection invalidation. Treat wrong-deletion cases as blockers for affected writer changes.
- **3.16–3.18** own graph, schedule, alert and planner lifetimes, exactly-once catch-up, cross-store restore consistency, protected files, cache gaps and installed upgrade drills. The full [roadmap](ROADMAP.md) and release gates remain in force.
