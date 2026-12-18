import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gitVisibleFiles } from "./helpers/guard-files.js";
import { describe, it } from "vitest";
import { checkChanges, sourceMoves } from "../../../scripts/architecture/changes.js";
import { inspect } from "../../../scripts/architecture/inspect.js";
import { fileBudget, regressions } from "../../../scripts/architecture/limits.js";

const file = "apps/dashboard/src/components/Panel.tsx";
const findings = (source: string) => inspect(file, source);
const sized = (count: number) => Array.from({ length: count }, () => "work();").join("\n");

describe("source policy", () => {
  it("checks the changes against the reviewed adoption commit", () => {
    const errors = checkChanges("263fcbcd6b8eeed29608851b6a8405e76c6ec90a");
    assert.deepEqual(errors, [], errors.join("\n"));
  }, 60_000);

  it("carries source budgets only across approved moves with a removed original", () => {
    const original = "src/systems/i9/search.ts";
    const moved = "packages/systems/src/i9/search.ts";
    assert.equal(sourceMoves([moved], []).size, 0);
    assert.equal(sourceMoves(["packages/systems/src/i9/new.ts"], [original]).size, 0);
    assert.equal(sourceMoves([moved], [original]).get(moved), original);
    const action = "src/control/ops/retry.ts";
    const destination = "packages/operations/src/control/ops/retry.ts";
    assert.equal(sourceMoves([destination], []).size, 0);
    assert.equal(sourceMoves([destination], [action]).get(destination), action);
    const view = "src/dashboard/components/Panel.tsx";
    assert.equal(sourceMoves([file], []).size, 0);
    assert.equal(sourceMoves([file], [view]).get(file), view);
    const tool = "tooling/ops/setup.ts";
    const setup = "src/scripts/ops/setup.ts";
    assert.equal(sourceMoves([tool], []).size, 0);
    assert.equal(sourceMoves([tool], [setup]).get(tool), setup);
    const existing = inspect(original, "// baseline\n" + sized(501));
    const current = inspect(moved, "// baseline\n// extra\n" + sized(502));
    assert.equal(regressions(existing, current).length, 3);
  });

  it("tracks an invoked function through comment removal and still rejects later growth", () => {
    const body = (note: string, count: number) => findings("(() => {\n" + note + sized(count) + "\n})();");
    const before = body("// setup\n", 61);
    const cleaned = body("", 61);
    assert.deepEqual(regressions(before, cleaned), []);
    assert.equal(regressions(cleaned, body("", 62)).length, 1);
  });

  it("keeps the frontend map in sync with every dashboard TSX file", () => {
    const map = readFileSync("docs/engineering/frontend-map.md", "utf8");
    const index = map.split("## Component index")[1];
    assert.ok(index, "Missing frontend component index");
    const mapped = Array.from(index.matchAll(/\]\(\.\.\/\.\.\/(apps\/dashboard\/[^)]+\.tsx)\)/g), match => match[1]);
    const views = gitVisibleFiles(["apps/dashboard"]).filter(path => path.endsWith(".tsx"));
    assert.ok(views.length > 0);
    assert.deepEqual(mapped.sort(), views.sort());
  });

  it("identifies comments without treating strings, URLs, regexes or JSX text as comments", () => {
    assert.deepEqual(findings('const url = "https://example.org"; const re = /[/][/]/; const x = <div>// text</div>;'), []);
    const two = findings("const node = <div>{/* text */}</div>; // note");
    assert.equal(two.length, 2);
    assert.equal(regressions(two, findings("// replacement")).length, 1);
    assert.equal(regressions(two, findings("// note\n// note")).length, 2);
    assert.equal(regressions(two, findings("\n// note")).length, 1);
    assert.deepEqual(findings('const raw = `/* literal */ ${"// data"}`;'), []);
    assert.deepEqual(inspect("cli.mjs", "#!/usr/bin/env node\nrun();"), []);
    assert.deepEqual(inspect("host.cs", '#if STAGED\nvar url = @"https://example.org";\n#endif'), []);
    assert.equal(inspect("host.cs", 'var value = "/* text */"; // note').length, 1);
    assert.equal(inspect("a.css", 'a{content:"/* text */"} /* note */').length, 1);
    assert.equal(inspect("a.html", "<!-- a --><script>// b\n</script>").length, 2);
    assert.equal(inspect("a.sh", "#!/bin/sh\necho '# text' # note").length, 1);
  });

  it("detects app hooks, aliases, namespace access, destructuring and re-exports", () => {
    for (const code of [
      "useEffect(run, []);",
      'import {useEffect as effect} from "react";',
      'export {useEffect as effect} from "react";',
      "React.useEffect(run, []);",
      "const {useEffect: local} = React;",
      'const local = React["useEffect"];',
    ]) assert.ok(findings(code).length > 0, code);
    const first = findings("useEffect(run, []);");
    assert.equal(regressions(first, findings("useEffect(other, []);")).length, 1);
    assert.equal(regressions(first, findings("useEffect(run, []);useEffect(run, []);")).length, 2);
    assert.deepEqual(findings('import {Calendar} from "@heroui/react"; useSyncExternalStore(sub, get);'), []);
  });

  it("selects budgets by role and rejects growth of an oversized function or file", () => {
    assert.equal(fileBudget("apps/dashboard/src/components/ui/Box.tsx"), "component");
    assert.equal(fileBudget("apps/dashboard/src/lib/useData.ts"), "hook");
    assert.equal(fileBudget("apps/server/src/http/routes/data.ts"), "route");
    assert.equal(fileBudget("src/workflows/test/run.ts"), "workflow");
    assert.equal(fileBudget("src/services/reports.ts"), "service");
    assert.equal(fileBudget("src/utils/url.ts"), "utility");
    assert.equal(fileBudget("tests/unit/core/session.test.ts"), "test");
    assert.equal(fileBudget("packages/systems/src/crm/selectors.ts"), undefined);
    assert.equal(fileBudget("src/generated/schema.ts"), undefined);
    const body = (count: number) => findings("function load(){\n" + sized(count) + "\n}");
    assert.equal(body(58).length, 0);
    assert.equal(body(59).length, 1);
    assert.equal(regressions(body(59), body(60)).length, 1);
    assert.deepEqual(regressions(body(60), body(59)), []);
    assert.equal(findings(sized(350)).length, 0);
    assert.equal(findings(sized(351)).length, 1);
  });

  it("allows types but blocks server modules at the browser boundary", () => {
    assert.deepEqual(findings('import type {Page} from "playwright";'), []);
    assert.deepEqual(findings('import {type Stats} from "node:fs";'), []);
    for (const code of [
      'import fs from "fs";', 'import "node:path";', 'export * from "playwright";',
      'import "@hr-automation/tracker/jsonl";', 'import "@hr-automation/platform/sqlite";',
      'import "@hr-automation/systems/ucpath";', 'import "@hr-automation/browser/session";', 'import "@hr-automation/services/config";',
      'import "@hr-automation/workflows/catalog";', 'import "@hr-automation/operations/run-launch";',
      'require("better-sqlite3");', 'import("@napi-rs/keyring");',
      'import "../../private-data.js";', 'import "../../private/values.json?raw";',
    ]) assert.equal(findings(code).length, 1, code);
    assert.equal(inspect("apps/dashboard/src/main.tsx", 'import "playwright";').length, 1);
    assert.deepEqual(inspect("src/core/server.ts", 'import "node:fs";'), []);
  });
});
