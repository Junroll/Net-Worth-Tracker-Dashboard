# Architecture decisions

Acceptance sets direction. Check [migration status](../MIGRATION_STATUS.md) for delivery and [architecture](../ARCHITECTURE.md) for running behavior.

| Record | Decision status |
| --- | --- |
| [001 · Shared Rust core](001-core.md) | Accepted direction |
| [002 · Database identity](002-identity.md) | Key choice superseded by 006 |
| [003 · Market providers](003-providers.md) | Accepted direction |
| [004 · Release isolation](004-release.md) | Accepted |
| [005 · Local and Sync](005-local-sync.md) | Accepted boundary |
| [006 · UUID identity](006-uuid.md) | Accepted direction · compatibility amended by 007 |
| [007 · Separate Local ledger history](007-rust-ledger.md) | Accepted · isolated foundation only |

## Record format

Use the next unused number and a short title. Keep superseded records, mark them superseded and link both ways to the replacement.

- **Status** — open, accepted or superseded. State implementation separately.
- **Context** — constraint and current evidence.
- **Decision or question** — scope, alternatives and reasons.
- **Consequences** — costs, constraints and transition.
- **Verification** — observable acceptance tests and links to evidence or pending checks.
