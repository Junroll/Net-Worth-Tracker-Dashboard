# 002 · Database identity

**Amended for Rust by [007](007-rust-ledger.md).** Its compatibility, revision and recovery decisions supersede conflicting text below. Original evidence retained.

**Key choice superseded by [ADR 006](006-uuid.md) · 28 December 2026.** The safeguards below still apply. Original decision follows.

Retain SQLite integer keys and `lumen_records` for all seven tracked entities. Strengthen reference handling. No key conversion, schema change or release is approved.

## Context

[Phase 1A inventory and 1B experiments](../IDENTITY_EVIDENCE.md) show why preservation means checking the intended object. A reused number can have the correct new mapping while a payment, annotation or graph still refers to its predecessor. Rewriting keys after that point can preserve the error perfectly. Local must support offline creation, recovery and transfer without a service.

## Decision

Use the existing opaque, lowercase 32-hex `record_id` as durable object identity within a validated ledger and owner context. It is unique across the tracking table. A live (entity, local key) is a lookup within one ledger generation. Enforce the expected entity and owner on every resolution. Keep integer foreign keys and the date plus local transaction order used in replay. Never infer chronology from stable IDs. Preserve order explicitly across rekeys.

| Object | Local key to retain | Reason and required lifetime |
| --- | --- | --- |
| Account | `accounts.id` | Owns the group even for a single balance. Keep through rename and archive. Guard a split against group links. |
| Holding | `holdings.id` | Preserves history through valid moves. Verify parent, account mode, funding and every bucket before moving. A single parent must retain exactly one child or be removed safely. |
| Transaction | `transactions.id` | Keeps compact ordered history. Give each leg its own record. Reverse and clean dependencies together, preserving both tombstones. |
| Goal | `goals.id` | Keep contributions with the goal and detach milestones on removal. Preserve the mapper revision separately. |
| Task, template or income schedule | `scheduled_tasks.id` | A successor is a new record. Keep occurrence revisions and the schedule token separate. Preserve historical receipts when scheduling ends. |
| Settings | `user_settings.id` | Keep the record and unique non-null owner relationship. Guard whole-document writes and preserve nested identities. |
| Constellation map | `constellation_maps.user_id` | The owner FK is the singleton PK. Keep a separate stable mapping and graph revision. Editing nodes does not replace the map identity. |

Keep owner 1 local. Keep alerts, market keys, dated FX, receipt keys and rebuildable projections outside tracking. Preserve dated FX as financial input. A rebuilt projection must reflect the new account keys. Do not rewrite price history to change private record identity.

## Required safeguards

- Use typed stable references for new durable cross-record links, or an equivalent checked binding to the intended record. Translate legacy fields only at known paths. Preserve unrelated text and distinguish absent, null and empty. Scope bucket, event and graph IDs to their container. Validate membership, inverse links, pair amounts and cardinality.
- Retain numeric APIs and dashboard tags as local adapters. Resolve edits against the expected record, revision and ledger generation under the same write reservation. Invalidate old selections and caches on replacement. A bare historical tag with no corroboration cannot authorize a destructive action. Version any required contract extension.
- Centralize cleanup across dashboard, public, bulk and cascade paths. Guard, explicitly detach or remove dependents in the same transaction. Never match by title, number alone or approximate value. Preserve each deleted record and its revision and acknowledgement history even after number reuse. Never auto-acknowledge on export.
- Keep whole-ledger replacement distinct from empty-target portable restore. Preserve exact IDs, acknowledgements where carried, tombstones and format-specific omissions. Reject duplicate IDs, ambiguous owners, missing tracked mappings and unsupported merges. Never combine independent ledgers by local number. Preserve the source and request reconciliation when intent cannot be established. A genuinely pre-tracking shape needs separate documented provenance before assigning first identities.

## Alternatives and consequences

**Present mapping alone** leaves unchecked JSON and stale commands. SQLite AUTOINCREMENT can prevent normal automatic reuse of committed rowids in that table while its sequence survives. It cannot protect explicit inserts, replacements, independent files, lost mappings or detached links. It adds sequence writes and offers no proof of intent.

**UUIDv7 primary keys** could eliminate one lookup and give new distributed records sortable IDs. The evaluated layout uses 16 network-order bytes, BLOB primary and foreign keys, WITHOUT ROWID tables and binary secondary indexes. A generator would use Unix milliseconds, version and variant bits and locally generated random payload, with collision checks and a same-millisecond or clock-regression policy. Serialize lowercase hex at existing boundaries. Decode legacy random hex byte-for-byte, preserving its original identity and history without asserting a UUID version. Retain owner singletons, revision and deletion metadata, numeric aliases and deterministic replay order. Existing graph, JSON, archive and command adapters still need the same safeguards.

The [measurements](../IDENTITY_EVIDENCE.md#cost-and-limits) favor direct binary lookup but show wider joins and indexes in the tested layout. Keeping the mapping avoids rebuilding every relationship and supporting two physical formats during recovery. It costs a second lookup and continuing validation of a second identity space. Revisit only if measured workloads or a concrete interoperability requirement justify conversion and an independently reversible prototype proves equivalent links, ordering and archives. No additional key layer is justified today.

**Verification.** Proceed independently with the [Phase 1C gates](../MIGRATIONS.md#identity-checklist-for-phase-1c). Keep [existing readers](../../src/backend/app/services/portable.py) and [tracking semantics](../../src/backend/app/services/change_tracking.py) under regression tests. Any conversion requires a separate decision and recovery proof.
