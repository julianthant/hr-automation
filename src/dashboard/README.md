# HR Dashboard

The [dashboard workspace](../../apps/dashboard/) builds and mounts this React interface. See the [frontend map](../../docs/engineering/frontend-map.md) for layout, component ownership and shared design decisions.

## Running

Start the SSE backend + Vite dev server:

```bash
npm run dashboard
```

Then open **http://localhost:5173**

### Dev server only (no SSE backend)

```bash
npm run dev:dashboard
```

### Production build

```bash
npm run build:dashboard
```

The build writes a single HTML file to `dist/dashboard/index.html`. It requires no private values. Keep examples synthetic and run the [browser integration](../../windows/check-dashboard.mjs) against isolated data.
