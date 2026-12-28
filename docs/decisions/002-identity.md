# 002 · Database identity

**OPEN · Phase 1B.** No key rewrite is authorized.

**Context.** SQLite uses local integer keys. [Change tracking](../../src/backend/app/services/change_tracking.py) maps selected entities to random stable IDs in `lumen_records` and retains revisions and deletion markers. Coverage is explicit. A feature embedded in settings may have no independent record.

**Question.** Which design should user-owned entities use?

| Alternative | Benefit | Cost to investigate |
| --- | --- | --- |
| Keep integer keys and the mapping | Compact joins and less conversion of existing data | Two identities to reconcile during imports, JSON translation and local key reuse |
| UUIDv7 primary keys | New records could carry portable keys directly | Wider indexes and foreign keys, rebuilding relationships and translating old references. Existing IDs and revision history still need preservation. |

**Consequences.** Map ownership, relational links and embedded JSON before deciding. Preserve existing stable IDs, revisions, tombstones, relationships and [portable imports](../../src/backend/app/services/portable.py) under either option. Leave high-volume price keys outside this decision.

**Verify** index size and migration risk on equivalent synthetic datasets. Round-trip older archives, linked transactions, goals and settings. Exercise delete and local key reuse without resurrecting records. Record gaps and recovery costs against the [upgrade policy](../MIGRATIONS.md).
