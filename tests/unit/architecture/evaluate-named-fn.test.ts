import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SCAN_DIRS = ["src", "packages", "apps/worker/src", "apps/dashboard/src", "apps/server/src"];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function evaluateCallbackSpans(src: string): Array<{ index: number; body: string }> {
  const spans: Array<{ index: number; body: string }> = [];
  const call = /\.(?:evaluate|evaluateAll|evaluateHandle|\$\$eval|\$eval)\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(src)) !== null) {
    let depth = 0;
    let i = src.indexOf("(", m.index);
    const start = i;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    spans.push({ index: m.index, body: src.slice(start, i) });
  }
  return spans;
}

const NAMED_BINDING =
  /\b(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?(?:\([^)]*\)|\w+)(?:\s*:\s*[^=]+?)?\s*=>|\bfunction\s+\w+\s*\(/;

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split("\n").length;
}

const ALLOWLIST = [
  "packages/systems/src/ucpath/job-summary.ts"
];

describe("architecture: no named functions inside page-evaluated callbacks", () => {
  it("flags a named arrow whose return type sits before =>", () => {
    const sample = "page.evaluate(() => { const dateKey = (date: Date): string => String(date); const viewports = (): HTMLElement[] => []; })";
    const span = evaluateCallbackSpans(sample)[0];
    assert.match(stripComments(span.body), NAMED_BINDING);
  });

  it("every evaluate/evaluateAll callback declares only anonymous callbacks", () => {
    const offenders: string[] = [];
    for (const dir of SCAN_DIRS) {
      for (const file of walk(join(ROOT, dir))) {
        const src = readFileSync(file, "utf8");
        for (const span of evaluateCallbackSpans(src)) {
          const hit = NAMED_BINDING.exec(stripComments(span.body));
          if (!hit) continue;
          
          const relativePath = relative(ROOT, file).replaceAll("\\", "/");
          if (ALLOWLIST.includes(relativePath)) continue;

          offenders.push(
            `${relativePath}:${lineOf(src, span.index)} — named binding inside an evaluated callback: ${hit[0].trim()}`,
          );
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `Named function(s) declared inside a page-evaluated callback. esbuild keep-names wraps these in \`__name(...)\`, `
        + `which is undefined in the browser page — the callback throws ReferenceError at runtime, in the page, on every call.\n`
        + `Fix: inline the helper (anonymous .map/.find callbacks are fine).\n\n`
        + offenders.join("\n"),
    );
  });
});
