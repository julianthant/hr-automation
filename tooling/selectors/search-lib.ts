export const SYSTEMS_DIR = "packages/systems/src";

export type ItemKind = "selector" | "lesson";

export interface IndexedItem {
  kind: ItemKind;
  system: string;
  title: string;
  body: string;
  tags: string[];
  ref: string;
}

export interface ScoredItem {
  item: IndexedItem;
  score: number;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

export function scoreItem(item: IndexedItem, queryTokens: string[]): number {
  const titleTokens = tokenize(item.title);
  const tagTokens = item.tags.flatMap(tokenize);
  const bodyTokens = new Set(tokenize(item.body));

  let score = 0;
  for (const qt of queryTokens) {
    for (const tt of titleTokens) {
      if (tt === qt) score += 3;
      else if (tt.includes(qt) || qt.includes(tt)) score += 2;
    }
    for (const tg of tagTokens) {
      if (tg === qt) score += 2;
      else if (tg.includes(qt) || qt.includes(tg)) score += 1.5;
    }
    if (bodyTokens.has(qt)) score += 0.5;
  }
  return score;
}

export function rank(items: IndexedItem[], query: string, limit = 10): ScoredItem[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const scored = items
    .map((item) => ({ item, score: scoreItem(item, queryTokens) }))
    .filter((x) => x.score > 0);

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.kind !== b.item.kind) return a.item.kind === "selector" ? -1 : 1;
    return a.item.title.localeCompare(b.item.title);
  });

  return scored.slice(0, limit);
}

export function parseSelectorsMarkdown(system: string, md: string): IndexedItem[] {
  const sections = md.split(/^## /m).slice(1);
  const out: IndexedItem[] = [];
  for (const section of sections) {
    const lines = section.split("\n");
    const headerLine = lines[0];
    const titleMatch = headerLine.match(/`([^`]+)`/);
    if (!titleMatch) continue;
    const title = titleMatch[1].replace(/\(\)$/, "");
    const body = section;
    const tagsMatch = body.match(/\*\*Tags:\*\*\s*(.+)/);
    const tags = tagsMatch
      ? tagsMatch[1].split(",").map((t) => t.trim()).filter(Boolean)
      : [];
    const refMatch = body.match(/\*\*Source:\*\*\s*\[`([^`]+)`\]/);
    const ref = refMatch ? refMatch[1] : `${SYSTEMS_DIR}/${system}/selectors.ts`;
    out.push({ kind: "selector", system, title, body, tags, ref });
  }
  return out;
}

export function parseLessonsMarkdown(system: string, md: string): IndexedItem[] {
  const sections = md.split(/^## (?=\d{4}-\d{2}-\d{2}[\s—-])/m).slice(1);
  const out: IndexedItem[] = [];
  for (const section of sections) {
    const headerLine = section.split("\n")[0];
    const title = headerLine.replace(/^\d{4}-\d{2}-\d{2}\s*[—-]\s*/, "").trim();
    const body = section;
    const tagsMatch = body.match(/\*\*Tags:\*\*\s*(.+)/);
    const tags = tagsMatch
      ? tagsMatch[1].split(",").map((t) => t.trim()).filter(Boolean)
      : [];
    out.push({
      kind: "lesson",
      system,
      title,
      body,
      tags,
      ref: `${SYSTEMS_DIR}/${system}/LESSONS.md`,
    });
  }
  return out;
}
