# SQLite upgrade policy

## What runs today

[Python startup](../src/backend/app/storage.py) rejects known legacy tables and missing required mapped columns except for two supported additions. It can add `scheduled_tasks.details` and `equity_history.open_price`, create missing mapped tables, install tracking and invalidation triggers, backfill classifications and maintain indexes. These checks do not establish a schema version or guarantee automatic pre-upgrade backups. See [legacy recovery](README.md#local-data). The production desktop filename transition is separate from schema conversion.

Keep three versions independent. The application version identifies a build. The planned monotonic SQLite `PRAGMA user_version` identifies the on-disk schema. The [portable archive format](README.md#data--storage-in-352) governs `.lumen` decoding. Never derive one from another. Validate each supported import before replacing a ledger. Phase 1C preserves current keys and mappings. [ADR 006](decisions/006-uuid.md) defines a later UUID target. The runner can proceed independently. It must not introduce a key conversion.

## Required runner behavior for Phase 1C and the port

1. **Reserve access.** Before startup writes or jobs, exclude other openers and writers. Hold the migration lock through validation and commit. Stop on contention. Inspect without modifying the file.
2. **Recognize the input.** Initialize a new or verified empty database using the canonical history. For a populated version-zero ledger, match a documented shape including columns, constraints, indexes and triggers before baselining. Cover both supported column additions. Reject unknown, inconsistent or newer schemas without writing. Report what compatible version or recovery path is needed.
3. **Protect existing data.** Check space for a private recovery copy, journal and staging. Take a SQLite-consistent backup including committed WAL contents. Reopen it independently and verify integrity, counts and identities against the source. Abort on insufficient space or failed verification. Never copy only the main file while WAL data may be outstanding.
4. **Apply in order.** Share one immutable sequence of SQL migrations between Python and Rust. Specify and test any non-SQL transforms for both. Apply every pending step across skipped releases. Commit baseline, schema, data and version atomically. Check foreign keys, integrity, expected counts, stable links, revisions, deletion markers and financial invariants before commit. For nontransactional work validate a staged database and use a recoverable atomic replacement.
5. **Recover safely.** Roll back on failure, including disk exhaustion. After interruption reacquire the lock, let SQLite recover, verify the committed state and resolve any staged replacement before resuming. Stop on ambiguity. Keep jobs disabled until validation succeeds. Repeated startup must make no migration changes. Run costly market backfills afterward.

## Recovery and proof

Reinstalling an older binary cannot reverse an upgrade. Stop all writers, preserve the failed files and sidecars privately, and restore a verified pre-upgrade backup into a clean isolated profile with a compatible binary. Never mix old journals with restored files. Check integrity, links, balances and restart before resuming. Explain any loss of changes since the backup.

Use synthetic fixtures for fresh and populated inputs, skips, concurrent opens, repeated launches, low space, failed checks, interruption around commit or swap, unsupported versions, older archive restores and recovery drills. Compare both runners during the port. See [phase gates](MIGRATION_STATUS.md#next-work).

## Identity checklist for Phase 1C

Apply the runner requirements above to these [observed cases](IDENTITY_EVIDENCE.md). This checklist describes future work.

- [ ] Exclude competing openers before filename or schema writes. Separate a missing or verified empty file from partial schemas. Inventory released version-zero shapes including PKs, affinities, nullability, defaults, FKs, indexes, trigger bodies and column order. Prove both nullable additions separately and together, including appended layouts. Refuse unexplained missing tables, views, stale objects, legacy names, unknown versions and ambiguous filename or sidecar states without repair.
- [ ] Preflight ownership, account modes, singleton counts, both directions of live mapping coverage, unique IDs, valid revisions and acknowledgements, retired goal tracking and repeated tombstones. Compare intended endpoints for typed embedded links, reciprocal funding, pair cardinality, statement amounts, buckets and graph membership. Separate inactive historical tokens from active destinations. Stop on unresolved ambiguity. Never synthesize missing history in an already tracked file.
- [ ] Verify a private, space-checked pre-upgrade backup with committed WAL, independent reopen, integrity, FKs, identities, ordered trades, balances and basis. Test rollback and matching-binary recovery before proceeding. Preserve the original even when archiving or verification fails.
- [ ] Exercise insert, selective holding updates, no-op updates, cascade, rollback, reuse, classification backfill and dirty ranges. Account for intended revision changes exactly once. Compare skipped-version upgrades with stepwise upgrades. Verify no migration writes on second and third open.
- [ ] Test independent older writers, v1 standard and complete, internal v1 and v2, current standard and complete, protected and streamed files and local recovery. Preserve each format's ordering and omissions. Check failed stages, reset versus replacement, cache rebuild and stale clients. Compare actual logical targets, including wrong-but-live negative controls.
- [ ] Inject contention, low space, failed checks and termination before and after each commit, checkpoint or swap. Reopen with clean sidecars, prove one coherent version or stop safely, and hold jobs until validated. Record outstanding preference and automatic-backup policy recovery separately. Do not infer release readiness from runner success.
