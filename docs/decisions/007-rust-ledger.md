# 007 · Separate Local ledger history

**Accepted · 29 December 2026.** Phase 3B.3 implements the isolated foundation only. [Status](../MIGRATION_STATUS.md) distinguishes evidence from future gates. This amends [002](002-identity.md) and [006](006-uuid.md) for Rust. Python remains the sole live owner.

## Context

[Evidence](../IDENTITY_EVIDENCE.md) shows that matching a reused number cannot recover intent. Replaying Python classifications, maintaining numeric aliases forever or mirroring live revisions in a registry would create competing authorities. Preserve the Python runner, fixtures, classifiers, archives and their exact behavior in their own environment.

## Decision

Start a distinct immutable history at Rust v1, application ID 0x4C554D52 and family lumen.local.rust. Reserve rust-local/ledger.sqlite under each [isolated edition](004-release.md). Require the profile lock, SQLite exclusion, verified recovery and exact recognition. No discovery or silent empty replacement on loss, coexistence or upgrade. Use a single offline owner, lineage ID, fresh installation epoch and explicit ordinal and publication counters. Future upgrades advance only recognized Rust revisions.

Keep standard-order binary UUIDs and explicit ordering. Retain all existing bits. New identities use UUIDv7. Each account, holding, posting, goal, task, settings and graph owns one revision. Manual events belong to holdings. Budget has an independent zero-based book revision. Keep deletion-only identities and terminal revisions, permanent compact accepted intents and distinct consumed slots. Preserve tokens even after deletion. Retain source spellings, bindings, revisions and acknowledgements in private evidence. No operational acknowledgement counter. Natural observation, occurrence, singleton and projection keys avoid redundant identities.

Money policy 1 pins 148 currencies at two places including fractional JPY, excluding KWD. Use checked i64 hundredths, signed only where specified. Exact decimal prices, rates, units and percentages allow 64 significant digits and up to 64 places each side. North Star tags fixed hundredths and percentage points with a boolean. Keep manual and linked values separate. Preserve explicit account types and whole-document graph and planner edits.

## Consequences and later contracts

[Shared core](001-core.md) adapters must version identity, money, missing links, retries and backup changes. Keep numeric clients and older archive recovery with Python. No permanent Rust number routes or Python archive reader. Before distribution revisit external users. Authorize private conversion separately on a verified copy, compare every identity, link, amount, order, day and screen and stop on ambiguity. Require explicit activation and rollback rehearsal. Preserve both histories after new writes and reconcile before undo.

Future writers must reserve before lookup, validate epoch and command digest before mutable preconditions and commit all revisions, effects, evidence and invalidations together. Both future archive modes carry receipts and slots. Round settlement once to nearest cent with ties away from zero, preserve exact aggregates until reporting, and match 64-digit ties-even basis operations. Prevent destructive nonzero toggles at zero planned income. Follow [003](003-providers.md) with lifetime daily history, 30 days hourly and latest session or rolling crypto day fine detail. Hold unresolved evidence. Store coverage and one displaced usable version per slot. Show gaps until reliable repair. No exhaustive correction log. [Local remains independent](005-local-sync.md).

## Verification

See [foundation checks](../TESTING.md#phase-3b3-foundation) and [migration policy](../MIGRATIONS.md). Require independent review, positive [writer safety tests](../REFERENCE.md#writer-blockers), financial replay, archive and device restore, installed platform durability and owner acceptance before cutover. No retirement, production activation or distribution here.
