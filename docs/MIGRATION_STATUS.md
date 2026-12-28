# Migration status

**27 December 2026 · Phase 0B documentation complete · Next is Phase 1A, read-only audit**

Last inspected source on `lumen-dev` was [cb2d3c0](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/cb2d3c064e0cb8395e148dff9df39c069699c33f). At inspection, `main` at [3c6cce7](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/3c6cce705618cf857e36540a5fe6871a1409c624) was an ancestor, four commits behind. [b33c644](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/b33c6440ce02f0d438d3e66e64c203c642d71c93) resolved the README and desktop build conflicts. Fetch again before working.

## Evidence and remaining checks

| Area | Evidence | Exit or follow-up |
| --- | --- | --- |
| Production | Python-backed [3.11.1](CHANGELOG.md#3111---2026-12-27) remains the baseline. See [current architecture](ARCHITECTURE.md). | Preserve this upgrade source through native parity. |
| 0A distribution | [Lab and publication are separate](UPDATES.md). [First Lab run](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/actions/runs/52206248743) passed Apple Silicon, Intel Mac, Windows x64 and Debian amd64 packaging. Owner reported Lab working on their Mac. | Other manual [acceptance checks](TESTING.md#phase-0a-acceptance) remain unconfirmed. At the next normally requested Lab build, upgrade over Lab with disposable data, confirm retention and verify production is untouched. |
| Production access | Owner reported a main-only production environment and three environment secrets. Effective scope, values and removal of broader grants are unverified. A main push runs CI only. | Follow the [4.0 checklist](ROADMAP.md#wrap-up-checklist-before-publishing-40) added in cb2d3c0. Non-publishing credential verification, scope audit, duplicate grant cleanup and readiness flag remain pending. No release action in 0B. |
| 0B governance | [Guide](../AGENTS.md), [decisions](decisions/README.md), [migration policy](MIGRATIONS.md) and this tracker are linked from the [entry point](README.md). | Local checks passed for links, anchors, source claims, workflow tests and the five handoff questions. Release checks are independent. |

## Next work

1. **1A · Read only.** Follow the [3.12 inventory](ROADMAP.md#312--audit-and-migrations). Deliver a source-linked map of schema, embedded references, readers, writers, jobs, contracts, duplicated rules and gaps. Identify ownership and risks before proposing changes. No cleanup or schema writes.
2. **1B · Open decision.** Resolve [database identity](decisions/002-identity.md) with per-entity evidence, import and link tests, size comparisons and migration risk. No key rewrite is approved.
3. **1C · Implementation pending.** Implement the [upgrade policy](MIGRATIONS.md) and prove safe upgrades, recovery and repeat startup on isolated fixtures.

Keep Python/FastAPI, the packaged sidecar and pipe, browser/Docker transport and TypeScript replay until their replacements pass parity. Preserve legacy startup checks and supported archive readers through the transition. Numeric representation and [provider coverage and rights](ROADMAP.md#317--market-data-and-currencies) still need validation. The [delivery sequence](ROADMAP.md#delivery-sequence) through 4.0 desktop and 4.1 mobile is a plan, never release approval.

The contributor changing a phase, decision or verification result updates only affected rows and evidence in the same commit. Refresh the date and last inspected revision. Distinguish local checks, hosted results and owner reports. Link to evidence instead of copying logs.
