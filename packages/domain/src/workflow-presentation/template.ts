export const KNOWN_TOKENS = [
  "name",
  "emplId",
  "email",
  "searchName",
  "pdfOriginalName",
  "label",
  "code",
  "HHMMSS",
  "runId4",
  "traceId",
  "id",
] as const;

const TOKEN_RE = /\{([a-zA-Z0-9]+)\}/g;

export function extractTokens(tpl: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of tpl.matchAll(TOKEN_RE)) {
    const tok = m[1];
    if (tok && !seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  const raw = tpl.replace(TOKEN_RE, (_full, tok: string) => (vars[tok] ?? "").trim());
  return tidy(raw);
}

function tidy(s: string): string {
  return s
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\s*[-·|]\s*(?=$|[-·|])/g, "")
    .replace(/^[\s\-·|]+|[\s\-·|]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
