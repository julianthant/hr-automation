# Tracker persistence

Use the named exports in [package.json](package.json). Keep HTTP handlers, React, workflow loaders and execution in their callers. [Dashboard composition](../../apps/server/src/dashboard-runtime.ts) supplies the scheduler and recovery operations. See [workspace ownership](../../docs/engineering/workspaces.md#tracker-storage) for the dependencies.

- Resolve the selected root and all storage paths with [paths.ts](src/paths.ts). Tests use fresh synthetic roots and profiles. Keep operator data, attachments and credentials out of fixtures and diagnostics.
- SQLite owns live control state. Append audit rows through [jsonl-io.ts](src/jsonl-io.ts) to the current local date and resolve cross-midnight history on read. Use [inherited rows](src/emit-inherited.ts) to retain shape, subject, trace and display metadata on control updates.
- Preserve partition dates, source generations, offsets and deletion records during replay. Restrict physical rewrites to offline compaction. Use the [platform SQLite adapter](../platform/src/sqlite.ts) for database access.
- Keep schema migrations ordered. Rebuild only projection state. Preserve task and attempt ownership, durable leases and the separate notification database.
- Resolve the current projection connection on each request. A replacement database invalidates prepared statements and cached results. Close temporary connections and stop maintenance with the listener.
- Keep attachment ownership separate from blob hashes. Use the same byte snapshot for hashing and writing. Preserve path containment and retention checks.

Run [the workspace tests](../../tests/unit/tracker/workspace.test.ts) for replacement, replay and scheduler cleanup. For desktop profile changes, verify a fresh relocated stage at step completion.
