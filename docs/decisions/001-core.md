# 001 · Shared Rust core

**Accepted direction.** The core is planned. [Today](../ARCHITECTURE.md) React and TypeScript use FastAPI and SQLite via a packaged Python sidecar on desktop or HTTP in browser development.

**Context and choice.** Desktop and mobile need the same offline financial rules. Put them in platform-independent `lumen-core` behind thin Tauri commands and one React/TypeScript interface. Keeping the sidecar would retain desktop packaging constraints. Putting rules in Tauri would couple tests to the shell. A replacement Rust HTTP server would add an unnecessary transport.

**Consequences.** Port one domain at a time behind [localRequest](../../src/frontend/src/core/transport.ts). Preserve the frontend contract, cached startup and background catch-up. Keep a single writer for each operation. Retire Python, pipes, Docker and browser support only after parity.

**Verify** identical requests, statuses, errors, persisted links, balances and restart behavior on separate synthetic ledgers. Test offline startup and delayed refresh under the [contract plan](../ROADMAP.md#313314--contracts-and-rust-foundation).
