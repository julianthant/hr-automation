export interface RunOptions {
  parallelWorkers?: number;
}

export const MIN_PARALLEL_WORKERS = 1;
export const MAX_PARALLEL_WORKERS = 8;

const AUTO_SENTINELS = new Set(["", "auto"]);

export function parseParallelWorkers(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (AUTO_SENTINELS.has(trimmed.toLowerCase())) return undefined;

    if (!/^\d+$/.test(trimmed)) {
      throw invalidWorkers(value);
    }
    return assertInRange(Number(trimmed), value);
  }

  if (typeof value === "number") {
    return assertInRange(value, value);
  }

  throw invalidWorkers(value);
}

function assertInRange(n: number, raw: unknown): number {
  if (!Number.isInteger(n) || n < MIN_PARALLEL_WORKERS || n > MAX_PARALLEL_WORKERS) {
    throw invalidWorkers(raw);
  }
  return n;
}

function invalidWorkers(raw: unknown): Error {
  return new Error(
    `parallelWorkers: ${JSON.stringify(raw)} is not a valid worker count — ` +
      `expected an integer in [${MIN_PARALLEL_WORKERS}, ${MAX_PARALLEL_WORKERS}] or "auto".`,
  );
}

export function normalizeRunOptions(
  input: { parallelWorkers?: unknown } | undefined,
): RunOptions {
  const parsed = parseParallelWorkers(input?.parallelWorkers);
  return parsed === undefined ? {} : { parallelWorkers: parsed };
}

export function runOptionsToDaemonFlags(options: RunOptions | undefined): { parallel?: number } {
  const n = options?.parallelWorkers;
  if (n !== undefined && n > MIN_PARALLEL_WORKERS) {
    return { parallel: n };
  }
  return {};
}

export function serializeRunOptionsForData(
  options: RunOptions | undefined,
): Record<string, string> {
  const n = options?.parallelWorkers;
  return n === undefined ? {} : { parallelWorkers: String(n) };
}
