import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { supported, inspect } from "./inspect.js";
import { workflowDestination } from "./workflow-moves.js";
import { regressions } from "./limits.js";

const options = { maxBuffer: 128 * 1024 * 1024 };
const hooks = new Set([".githooks/pre-commit", ".githooks/pre-push"]);

function paths(args: string[]): string[] {
  return execFileSync("git", args, { ...options, encoding: "utf8" })
    .split("\0").filter(file => supported.test(file) || hooks.has(file));
}

function snapshots(ref: string, files: string[]): Map<string, string> {
  const input = files.map(file => ref + ":" + file + "\0").join("");
  const data = execFileSync("git", ["cat-file", "--batch", "-z"], { ...options, input });
  const result = new Map<string, string>();
  let offset = 0;
  for (const file of files) {
    const end = data.indexOf(10, offset);
    const header = data.toString("utf8", offset, end);
    offset = end + 1;
    if (header.endsWith(" missing")) continue;
    const size = Number(header.split(" ")[2]);
    if (!Number.isSafeInteger(size)) throw new Error("Unreadable Git object for " + file);
    result.set(file, data.toString("utf8", offset, offset + size));
    offset += size + 1;
  }
  return result;
}

export function systemDestination(path: string): string | undefined {
  if (path.startsWith("src/systems/")) return "packages/systems/src/" + path.slice("src/systems/".length);
  if (path === "src/domain/separation-job.ts") return "packages/domain/src/separation-job.ts";
  if (path === "src/infra/auth/login.ts" || path === "src/infra/auth/duo-login-flows.ts") {
    return path.replace("src/infra/", "packages/systems/src/");
  }
}

export function dashboardDestination(path: string): string | undefined {
  if (path === "src/dashboard-runtime.ts") return "apps/server/src/dashboard-runtime.ts";
  if (path === "src/dashboard/tsconfig.json") return "apps/dashboard/tsconfig.json";
  if (/^src\/dashboard\/(README|AGENTS)\.md$/.test(path)) return path.replace("src/", "apps/");
  if (path.startsWith("src/dashboard/")) return path.replace("src/dashboard/", "apps/dashboard/src/");
  if (path === "src/tracker/dashboard/editor.ts") return "packages/operations/src/editor.ts";
  if (path === "src/tracker/workflow-presentation/effective.ts") return "packages/operations/src/workflow-presentation/effective.ts";
  if (/^src\/tracker\/workflow-(design|presentation)\//.test(path)) return path.replace("src/tracker/", "packages/tracker/src/");
  if (/^src\/domain\/(ocr-steps|operation-status|queue-row-status-index|settings\/reference|workflow-design\/[^/]+|workflow-presentation\/step-display|workflow-runtime\/(projection|validate))\.ts$/.test(path)) {
    return path.replace("src/domain/", "packages/domain/src/");
  }
}

export function sourceMoves(files: string[], deleted: string[]): Map<string, string> {
  const moves = new Map<string, string>();
  for (const original of deleted) {
    const destination = systemDestination(original) ?? workflowDestination(original) ?? dashboardDestination(original);
    if (destination && files.includes(destination)) moves.set(destination, original);
  }
  return moves;
}

export function checkChanges(base: string, staged = false): string[] {
  const files = paths(["diff", "--no-renames", "--name-only", "--diff-filter=ACMT", "-z",
    ...(staged ? ["--cached"] : []), base, "--"]);
  if (!staged) files.push(...paths(["ls-files", "--others", "--exclude-standard", "-z"]));
  if (!files.length) return [];
  const deleted = paths(["diff", "--no-renames", "--name-only", "--diff-filter=D", "-z",
    ...(staged ? ["--cached"] : []), base, "--"]);
  const moves = sourceMoves(files, deleted);
  const before = snapshots(base, [...files, ...moves.values()]);
  const index = staged ? snapshots("", files) : undefined;
  const errors: string[] = [];
  for (const file of files) {
    const previous = before.has(file) ? file : moves.get(file) ?? file;
    const old = (before.get(previous) ?? "").replaceAll("\r\n", "\n");
    const current = index ? index.get(file) : readFileSync(file, "utf8");
    if (current === undefined) throw new Error("Missing staged file " + file);
    const code = current.replaceAll("\r\n", "\n");
    if (old === code) continue;
    try {
      const added = regressions(old ? inspect(previous, old) : [], inspect(file, code));
      for (const item of added) errors.push(file + ":" + item.line + " " + item.message);
    } catch (error) {
      throw new Error("Cannot inspect " + file, { cause: error });
    }
  }
  return errors;
}
