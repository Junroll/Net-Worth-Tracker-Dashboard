# 006 · UUID identity across storage and transport

**Amended for Rust by [007](007-rust-ledger.md).** Its compatibility, revision and recovery decisions supersede conflicting text below. Original evidence retained.

**Accepted direction · 28 December 2026 · implementation pending.** Supersedes the key choice in [ADR 002](002-identity.md). Its reference safeguards still apply. The [Phase 1C runner](../MIGRATIONS.md) must preserve the existing ledger unchanged with respect to identity.

## Decision

Use UUIDv7 by default for newly generated primary keys throughout Lumen, including market history rows that need a surrogate ID. Generate once on creation, including offline. Reuse that value across storage, foreign keys, durable references and transport. Keep a natural or composite primary key when it makes a separate identifier redundant. Document exceptions per table before conversion.

| Boundary | Target representation |
| --- | --- |
| Shared Rust core | Typed `Uuid` |
| SQLite | 16-byte BLOB in standard UUID byte order. Enforce binary type and length. |
| Future PostgreSQL adapter | Native `uuid` with the same bits, subject to the [private Sync boundary](005-local-sync.md) |
| New JSON and React contracts | Canonical lowercase hyphenated UUID string |

Existing numeric routes and archive readers remain supported. Version any wire change explicitly. Preserve original stable IDs and their exact legacy encodings on old interfaces. Legacy random 128-bit values are not necessarily v7. Never regenerate them to change their version. Preserve revision, acknowledgement, tombstone, owner and ledger-generation semantics. Keep transaction replay order explicit, including same-day ties.

## Rationale and limits

A single identity across devices reduces translation for offline creation and future shared code. [Phase 1B](../IDENTITY_EVIDENCE.md) showed that retaining integers and a mapping is viable. The UUID prototype used 13.9% more compact storage at 100,000 transactions and had slower aggregate joins. Price rows were excluded. We accept the tradeoff in principle and will measure the full layout before rollout.

A UUID cannot recover a lost association. Check the intended entity, owner, revision and ledger generation before destructive writes. Reject ambiguous links and clean up dependents atomically. A UUID also cannot deduplicate independent observations. Enforce the logical market key and the [provider reconciliation rules](003-providers.md) separately.

## Verification before conversion

Use disposable ledgers to prove byte-for-byte ID round trips, legacy import and export, linked reversals, stale-command rejection, deletion and reuse, rollback, restart and unchanged financial results. Compare representative history sizes, indexes and query plans including lifetime daily data. Verify any natural-key exceptions and the compatibility plan before authorizing a separate conversion. This record authorizes no runtime changes.
