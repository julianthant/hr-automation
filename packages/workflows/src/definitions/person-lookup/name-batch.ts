import { log } from "@hr-automation/tracker/log";
import { normalizeName } from "@hr-automation/domain/identity/person-name";

export function dedupeNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    if (seen.has(n)) {
      log.warn(`Duplicate name skipped: "${n}"`);
      continue;
    }
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function prepareNames(names: string[]): string[] {
  return dedupeNames(names.map(normalizeName));
}
