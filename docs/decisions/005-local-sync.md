# 005 · Local and Sync

**Accepted boundary.** Local runs independently. Sync is future private work.

**Context and choice.** Local must remain useful offline and ready for open source. A mandatory backend would tie ledger access to service availability. Forking the UI would risk divergent financial behavior. A future private distribution may reuse the public UI and core to offer Local and Sync modes.

**Consequences.** Keep generic identities and recovery useful locally. Pairing, authentication, hosted services, conflict handling, subscriptions, billing, licensed market redistribution and credentials belong in the private project. No Sync implementation or private dependency belongs here.

**Verify** a standalone Local build can open, post, read cached history and restore offline without an account or subscription. Check dependencies and network calls. Before private distribution prove [update channels](../ROADMAP.md#41-and-beyond) cannot overwrite each other.
