# 004 · Release isolation

**Accepted · build separation implemented on lumen-dev.** See [pending verification](../MIGRATION_STATUS.md).

**Context and choice.** A branch changes source files but installed binaries can still open the same ledger. Runtime switches risk selecting the wrong profile. Use one codebase with [build-time editions](../../src/frontend/desktop-variant.mjs) and [native identity checks](../../src/frontend/src-tauri/src/main.rs) instead of separate forks.

**Consequences.** Production and Lab have separate installer identities, profiles, recovery files, credential services and backup rotations. [Lab](../../.github/workflows/lab.yml) produces artifacts only and has no updater. Manual selection pins lumen-dev for one platform or all four. On push to lumen-dev the [selector](../../.github/desktop.py) requires exact `[build lab]` in the head commit subject for all four. Both editions reuse [packaging](../../.github/workflows/package.yml). Only intentional, version-confirmed [publication](../../.github/workflows/desktop.yml) from current main signs and publishes production updates.

**Verify** [side-by-side use and upgrades](../TESTING.md#phase-0a-acceptance), independent vaults and pruning, production-only updater traffic and [release gates](../UPDATES.md) in disposable environments.
