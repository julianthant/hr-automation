# Dashboard

Read the [frontend map](../../docs/engineering/frontend-map.md) before editing layout, controls or interaction patterns. Update that file when adding, renaming or retiring a TSX file. Keep design guidance there.

- Follow the current dashboard shell and shared primitives. Derive state from the selected workflow, date and run. Use existing stores and event handlers. Keep application-owned effects out of all local components, including UI wrappers.
- Keep backend modules and credentials out of the browser bundle. Preserve the local API authentication setup in [the browser entry](../../apps/dashboard/src/main.tsx). The dashboard must never receive a stored password.
- Keep the development demo synthetic. Never connect demo controls to production writes or surface an unfinished feature as available.
- Verify the dashboard type project, production build and isolated browser integration from the root guide. Check keyboard focus, both themes, long queues and narrow windows. Use synthetic test data only.
