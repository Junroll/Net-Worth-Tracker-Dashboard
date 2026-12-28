# Migration status

**28 December 2026 · UUID direction accepted · Next is Phase 1C**

Last inspected source on `lumen-dev` was [2332a22](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/2332a22a521cf2214d80e8226e59d77c1f5b8801). At inspection, `main` at [3c6cce7](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/3c6cce705618cf857e36540a5fe6871a1409c624) was an ancestor, six commits behind. [b33c644](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/commit/b33c6440ce02f0d438d3e66e64c203c642d71c93) resolved the README and desktop build conflicts. Fetch again before working.

## Evidence and remaining checks

| Area | Evidence | Exit or follow-up |
| --- | --- | --- |
| Production | Python-backed [3.11.1](CHANGELOG.md#3111---2026-12-27) remains the baseline. See [current architecture](ARCHITECTURE.md). | Preserve this upgrade source through native parity. |
| 0A distribution | [Lab and publication are separate](UPDATES.md). [First Lab run](https://github.com/Junroll/Net-Worth-Tracker-Dashboard/actions/runs/52206248743) passed Apple Silicon, Intel Mac, Windows x64 and Debian amd64 packaging. Owner reported Lab working on their Mac. | Other manual [acceptance checks](TESTING.md#phase-0a-acceptance) remain unconfirmed. At the next normally requested Lab build, upgrade over Lab with disposable data, confirm retention and verify production is untouched. |
| Production access | Owner reported a main-only production environment and three environment secrets. Effective scope, values and removal of broader grants are unverified. A main push runs CI only. | Follow the [4.0 checklist](ROADMAP.md#wrap-up-checklist-before-publishing-40) added in cb2d3c0. Non-publishing credential verification, scope audit, duplicate grant cleanup and readiness flag remain pending. No release action in 0B. |
| 0B governance | [Guide](../AGENTS.md), [decisions](decisions/README.md), [migration policy](MIGRATIONS.md) and this tracker are linked from the [entry point](README.md). | Local checks passed for links, anchors, source claims, workflow tests and the five handoff questions. Release checks are independent. |
| 1A inventory | [Static source findings](IDENTITY_EVIDENCE.md#what-the-code-owns) at f0198a8. Full read-only audit delivered separately. | Preserve existing contracts and distinguish inferred risks from observed failures. |
| 1B identity | [ADR 006](decisions/006-uuid.md) supersedes the integer key choice in [ADR 002](decisions/002-identity.md). [Local evidence](IDENTITY_EVIDENCE.md) includes 117 passing backend tests, historical exports, synthetic failures and two storage prototypes. | Validate UUID storage with [lifetime daily history](decisions/003-providers.md) before conversion. Current integers and mappings remain in place through 1C. |

## Next work

1. **1C · Implementation pending.** Build the [runner](MIGRATIONS.md#identity-checklist-for-phase-1c) independently of any key conversion. Prove preflight, ordered upgrades, rollback and repeat startup.
2. Carry [reproduced failures and open tests](IDENTITY_EVIDENCE.md#remaining-work) into the relevant contract and domain milestones.

Keep Python/FastAPI, the packaged sidecar and pipe, browser/Docker transport and TypeScript replay until their replacements pass parity. Preserve legacy startup checks and supported archive readers through the transition. Numeric representation and [provider coverage and rights](ROADMAP.md#317--market-data-and-currencies) still need validation. The [delivery sequence](ROADMAP.md#delivery-sequence) through 4.0 desktop and 4.1 mobile is a plan, never release approval.

The contributor changing a phase, decision or verification result updates only affected rows and evidence in the same commit. Refresh the date and last inspected revision. Distinguish local checks, hosted results and owner reports. Link to evidence instead of copying logs.
