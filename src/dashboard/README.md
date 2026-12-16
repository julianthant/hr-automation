# HR Dashboard

Real-time split-panel dashboard for monitoring HR workflow progress. See the [frontend map](../../docs/engineering/frontend-map.md) for layout, component ownership and shared design decisions.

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

Outputs a single-file HTML to `dist/dashboard/index.html`.
