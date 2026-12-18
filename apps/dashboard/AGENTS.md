# Dashboard

Start with the [frontend map](../../docs/engineering/frontend-map.md). Update it for TSX additions, moves and removals, ownership changes and reusable design decisions. Reuse the mapped shell, primitives and semantic tokens.

- Derive views from the selected workflow, date and run. Key reads and drafts by their actual owner. Keep mutations in user actions. Check indexed entries before use and distinguish a missing count from zero.
- Use [browser-safe exports](../../docs/engineering/workspaces.md#browser-dependencies) from domain and contracts. Keep local API authentication installed before React mounts in [main.tsx](src/main.tsx). Send controls through the authenticated API. Never bundle Node services or expose a stored password to the dashboard.
- Use native controls, visible focus and accessible names, including for icon buttons. Preserve keyboard navigation, Escape and focus return. Announce async errors and disable pending actions.
- Keep the [rebuild demo](src/components/dev/rebuild-demo/) development-only and synthetic. Never call production launch or write paths, bypass safety gates or present unfinished capabilities as live. Keep skipped steps' replacement inputs mandatory and launch only from Confirm. See the [launcher tests](../../tests/unit/dashboard/rebuild-demo-runstart-timeline.test.ts).
- Check affected states in both themes, including empty and long queues, errors and narrow windows. Use the [frontend map's browser checks](../../docs/engineering/frontend-map.md#design-decisions) at step completion.
