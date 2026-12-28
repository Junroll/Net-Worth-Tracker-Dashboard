# Working on Lumen

## Before editing

Fetch remote heads, check `git status -sb`, read applicable AGENTS.md files and open the [progress tracker](docs/MIGRATION_STATUS.md). Work on `lumen-dev`. Preserve local edits and newer remote work. Integrate concurrent changes safely and repeat affected checks. Never force-push. Merging to main, publishing, changing secrets and triggering packaging each require explicit authorization. Put `[build lab]` in the pushed head subject only for an explicitly requested Lab build.

Use [Lumen Lab](docs/DEVELOPMENT.md) for desktop development. In `src/frontend` run `npm ci` then `npm run desktop:dev`. Check the edition before writing. Keep installer identities, profiles, credential namespaces, backup rotations and updater behavior separate. Lab has no updater. Docker has its own persistent development ledger. **Never test against a live ledger**, including an existing Lab or Docker profile. Use disposable profiles and synthetic or isolated fixtures. Never commit private ledgers, exports, credentials, signing keys, installers or caches.

## Preserve behavior

- Keep Local usable offline without an account, subscription or private service. Keep Sync implementation, billing, hosted market data and private credentials [outside this repository](docs/decisions/005-local-sync.md).
- Maintain one shared UI. Separate presentation, transport, financial rules, persistence and provider adapters. Preserve [current contracts](docs/ARCHITECTURE.md) including payloads, response shapes, omissions, nulls, status codes, errors, dates, IDs and links. Duplicate a rule only with a documented migration reason, parity tests and retirement plan.
- Test every financial change. Protect fractional quantities, settlement rounding, cost basis, linked postings and reversals, dated FX, historical projections, offline reads and exactly-once schedules across retries and restarts. Keep one writer per operation, one transaction for dependent writes and one scheduler per ledger.
- Preserve existing databases and supported `.lumen` archives. Require an explicit [migration and recovery plan](docs/MIGRATIONS.md) for schema changes. Before removing code, check references, dynamic entry points, runtime and packaging paths. Prove equivalent behavior or document intentional retirement. Keep edits scoped and update related tests and docs.

## Choose checks

Use [test prerequisites and scenarios](docs/TESTING.md). Run applicable rows together.

| Change | Minimum checks |
| --- | --- |
| Documentation | Verify links, anchors, paths and claims against source. Stage intended files and run `git diff --cached --check` at root. |
| Frontend | In `src/frontend`, run `npm ci && npm test && npm run build`. Smoke-test affected interactions. |
| Python backend | In `src/backend`, run `uv run --locked python -m pytest`. For trade rules extend [shared cases](tests/ledger-replay.json) and run both suites. |
| Native shell or packaging | After frontend setup run `npm run desktop:check` there. For workflow edits run `python3 .github/test_desktop.py` and `actionlint .github/workflows/*.yml` at root. Only when authorized, package Lab with `npm run desktop:build` in `src/frontend` and verify on the target OS. |
| Future Rust core | Once present, run its domain tests and compare contracts, persisted effects and restart results against isolated reference fixtures. |

Update affected [tracker](docs/MIGRATION_STATUS.md) rows and evidence in the same commit. Hand off the branch, revisions, files changed, checks actually run and results. Separate local checks, hosted CI and manual reports. State gaps, risks and the next task.
