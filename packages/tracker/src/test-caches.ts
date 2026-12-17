const resets = new Set<() => void>();

export function registerDashboardCacheReset(reset: () => void): void {
  if (process.env.VITEST) resets.add(reset);
}

export function __resetAllDashboardCachesForTests(): void {
  for (const reset of resets) reset();
}
