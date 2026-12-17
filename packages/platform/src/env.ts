export function numEnv(
  key: string,
  fallback: number,
  opts?: { integer?: boolean; min?: number },
): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  if (opts?.integer && !Number.isInteger(n)) return fallback;
  if (opts?.min !== undefined && n < opts.min) return fallback;
  return n;
}
