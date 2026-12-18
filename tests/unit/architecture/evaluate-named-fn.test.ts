import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { productionSourceFiles, repoRelative } from "./helpers/guard-files.js";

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
    for (const file of productionSourceFiles()) {
      const src = readFileSync(file, "utf8");
      for (const span of evaluateCallbackSpans(src)) {
        const hit = NAMED_BINDING.exec(stripComments(span.body));
        if (!hit) continue;

        const relativePath = repoRelative(file);
        if (ALLOWLIST.includes(relativePath)) continue;

        offenders.push(
          `${relativePath}:${lineOf(src, span.index)} — named binding inside an evaluated callback: ${hit[0].trim()}`,
        );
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
