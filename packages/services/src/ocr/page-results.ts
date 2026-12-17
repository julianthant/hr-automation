import type { ZodType } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import type { PerPageOcrResult } from "./per-page.js";

export interface PageOutcome {
  page: number;
  success: boolean;
  error?: string;
  poolKeyId?: string;
  attemptedKeys?: string[];
  attempts?: number;
  rawRecords?: unknown[];
}

function unwrapRecords(results: PageOutcome[]) {
  for (const r of results) {
    if (!r.success || !r.rawRecords) continue;
    r.rawRecords = r.rawRecords.flatMap((rec) => {
      if (rec && typeof rec === "object" && Array.isArray((rec as { records?: unknown }).records)) {
        return (rec as { records: unknown[] }).records;
      }
      if (rec && typeof rec === "object" && Array.isArray((rec as { data?: unknown }).data)) {
        return (rec as { data: unknown[] }).data;
      }
      return [rec];
    });
  }
}

export function finalize<T>(
  results: PageOutcome[],
  schema: ZodType<T>,
  poolSummary: string,
): PerPageOcrResult<T> {
  unwrapRecords(results);
  const records: Array<T & { sourcePage: number }> = [];

  const schemaDropErrors = new Map<number, string[]>();
  const parsedPageNums = new Set<number>();

  for (const r of results) {
    if (!r.success || !r.rawRecords) continue;
    for (const [idx, rec] of r.rawRecords.entries()) {
      const withInjects =
        rec && typeof rec === "object"
          ? { rowIndex: idx, ...(rec as Record<string, unknown>), sourcePage: r.page }
          : rec;
      const parsed = schema.safeParse(withInjects);
      if (!parsed.success) {
        const rawJson = recordJson(rec);
        const reason = parsed.error.issues
          .slice(0, 1)
          .map((i) => `${i.path.length > 0 ? i.path.join(".") + ": " : ""}${i.message}`)
          .join("; ");
        log.warn(
          `runOcrPerPage page ${r.page} record dropped (schema): ${reason} — raw: ${rawJson.slice(0, 300)}`,
        );
        const existing = schemaDropErrors.get(r.page) ?? [];
        existing.push(reason);
        schemaDropErrors.set(r.page, existing);
        continue;
      }
      parsedPageNums.add(r.page);
      records.push({ ...(parsed.data), sourcePage: r.page });
    }
  }

  const finalPages = results.map((r) => {
    if (!r.success) {
      return { page: r.page, success: false, error: r.error, poolKeyId: r.poolKeyId, attemptedKeys: r.attemptedKeys, attempts: r.attempts };
    }
    const drops = schemaDropErrors.get(r.page);
    const hasValidRecord = parsedPageNums.has(r.page);
    if (drops && drops.length > 0 && !hasValidRecord) {
      const error = `schema validation dropped all ${drops.length} record(s): ${drops.slice(0, 2).join("; ")}`;
      log.warn(`runOcrPerPage page ${r.page} marked FAILED: ${error}`);
      return { page: r.page, success: false, error, poolKeyId: r.poolKeyId, attemptedKeys: r.attemptedKeys, attempts: r.attempts };
    }
    return { page: r.page, success: true, error: r.error, poolKeyId: r.poolKeyId, attemptedKeys: r.attemptedKeys, attempts: r.attempts };
  });

  return {
    records,
    pages: finalPages,
    poolSummary,
  };
}

function recordJson(rec: unknown) {
  try {
    return JSON.stringify(rec);
  } catch {
    return String(rec);
  }
}
