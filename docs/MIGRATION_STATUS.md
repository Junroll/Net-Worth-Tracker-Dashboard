# Migration status

**28 December 2026 · Phase 1C recovery follow-up · Next is reference contracts**

Phase 1C started on [de44c7a](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/de44c7aa109fe24190edf5535c58dd1fa2855df3) on lumen-dev. The follow-up reviewed [04437a9](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/04437a92aa54d31ed257cb20d6b89e06f03b7c22). The inspected main revision was [3c6cce7](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/3c6cce705618cf857e36540a5fe6871a1409c624). Fetch again before working.

## Evidence and remaining checks

| Area | Evidence | Exit or follow-up |
| --- | --- | --- |
| Production | Python-backed [3.11.1](CHANGELOG.md#3111---2026-12-27) remains the baseline. See [current architecture](ARCHITECTURE.md). | Preserve this upgrade source through native parity. |
| 0A distribution | [Lab and publication are separate](UPDATES.md). [First Lab run](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/actions/runs/52206248743) passed Apple Silicon, Intel Mac, Windows x64 and Debian amd64 packaging. Owner reported Lab working on their Mac. | Other manual [acceptance checks](TESTING.md#phase-0a-acceptance) remain unconfirmed. For the authorized 1C build, upgrade the previous Lab installation with disposable data, confirm retention and verify production isolation. |
| Production access | Owner reported a main-only production environment and three environment secrets. Effective scope, values and removal of broader grants are unverified. A main push runs CI only. | Follow the [4.0 checklist](ROADMAP.md#wrap-up-checklist-before-publishing-40) added in cb2d3c0. Non-publishing credential verification, scope audit, duplicate grant cleanup and readiness flag remain pending. No release action in 0B. |
| 0B governance | [Guide](../AGENTS.md), [decisions](decisions/README.md), [migration policy](MIGRATIONS.md) and this tracker are linked from the [entry point](README.md). | Local checks passed for links, anchors, source claims, workflow tests and the five handoff questions. Release checks are independent. |
| 1A inventory | [Static source findings](IDENTITY_EVIDENCE.md#what-the-code-owns) at f0198a8. Full read-only audit delivered separately. | Preserve existing contracts and distinguish inferred risks from observed failures. |
| 1B identity | [ADR 006](decisions/006-uuid.md) supersedes the integer key choice in [ADR 002](decisions/002-identity.md). [Local evidence](IDENTITY_EVIDENCE.md) includes 117 passing backend tests, historical exports, synthetic failures and two storage prototypes. | Validate UUID storage with [lifetime daily history](decisions/003-providers.md) before conversion. Current integers and mappings remain in place through 1C. |
| 1C SQLite | [Version 1 and all six gates](MIGRATIONS.md#identity-checklist-for-phase-1c) have [local tests and a pinned recovery drill](TESTING.md#phase-1c-recovery). On Linux the locked backend suite, frontend tests and build, release gate tests and source pipe checks passed. | Native configuration tests passed. Cargo and WebKitGTK were unavailable locally. Hosted CI, OS-specific durability, inherited Windows permissions and installed Lab checks are separate. No release or UUID conversion. |
| 1C follow-up | Reproduced the interrupted empty file and the accepted deposit that blocked restart. [Private first launch](MIGRATIONS.md#opening-a-ledger) and [Unallocated coverage](TESTING.md#phase-1c-recovery) passed on Linux. The locked backend suite passed with warnings as errors (214 previous cases plus 10 startup and 12 allocation cases). All four historical drills, changed Python lint and source pipe checks for both editions passed. | Schema, archive and app versions are unchanged. Check hosted CI and all four Lab artifacts on this push. Installer upgrade, retention and production isolation still require owner verification. |

## Next work

1. **3.13 · Reference contracts.** Freeze response shapes, side effects, ordering and restart behavior on isolated fixtures, including known failure controls. Keep UUID conversion behind its own decision and evidence.
2. Carry [reproduced failures and open tests](IDENTITY_EVIDENCE.md#remaining-work) into the relevant contract and domain milestones.

Keep Python/FastAPI, the packaged sidecar and pipe, browser/Docker transport and TypeScript replay until their replacements pass parity. Preserve the versioned startup boundary and supported archive readers through the transition. Numeric representation and [provider coverage and rights](ROADMAP.md#317--market-data-and-currencies) still need validation. The [delivery sequence](ROADMAP.md#delivery-sequence) through 4.0 desktop and 4.1 mobile is a plan, never release approval.

The contributor changing a phase, decision or verification result updates only affected rows and evidence in the same commit. Refresh the date and last inspected revision. Distinguish local checks, hosted results and owner reports. Link to evidence instead of copying logs.
