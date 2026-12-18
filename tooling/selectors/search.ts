import { isMainModule } from "../main-module.js";

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  SYSTEMS_DIR,
  parseSelectorsMarkdown,
  rank,
  type IndexedItem,
} from "./search-lib.js";

export function loadIndex(): IndexedItem[] {
  const items: IndexedItem[] = [];
  for (const sys of readdirSync(SYSTEMS_DIR)) {
    const selPath = join(SYSTEMS_DIR, sys, "SELECTORS.md");
    if (existsSync(selPath)) items.push(...parseSelectorsMarkdown(sys, readFileSync(selPath, "utf8")));
  }
  return items;
}

function main(): void {
  const query = process.argv.slice(2).join(" ").trim();
  if (!query) {
    console.error('Usage: npm run selector:search "<intent>"');
    console.error('Example: npm run selector:search "comp rate"');
    process.exit(1);
  }

  const items = loadIndex();
  if (items.length === 0) {
    console.error(
      "No selector catalogs found. Run `npm run selectors:catalog` first.",
    );
    process.exit(1);
  }

  const ranked = rank(items, query, 10);
  if (ranked.length === 0) {
    console.log(`No matches for "${query}".`);
    console.log("Try a broader term or inspect selectors.json in the system registry.");
    return;
  }

  console.log(`Top ${ranked.length} matches for "${query}":\n`);
  for (const { item, score } of ranked) {
    console.log(`[selector]  [${item.system}/${item.title}]  score=${score.toFixed(1)}`);
    console.log(`           ref: ${item.ref}`);
    if (item.tags.length > 0) console.log(`           tags: ${item.tags.join(", ")}`);
    console.log();
  }
}

if (isMainModule(import.meta.url)) {
  main();
}
