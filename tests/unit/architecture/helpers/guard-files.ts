import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { extname, relative, resolve } from "node:path";

export const REPO_ROOT = process.cwd();
export const PRODUCTION_ROOTS = ["tooling", "apps/desktop/src", "apps/dashboard/src", "apps/server/src", "apps/worker/src", "packages"];

export function productionSourceFiles(): string[] {
  return PRODUCTION_ROOTS.flatMap(root => walkFiles(resolve(REPO_ROOT, root)));
}

export interface WalkFilesOptions {
  readonly extensions?: readonly string[];
  readonly missing?: "error" | "planned-empty";
}

export function walkFiles(
  root: string,
  options: WalkFilesOptions = {},
): string[] {
  const extensions = options.extensions ?? [".ts", ".tsx"];
  if (!existsSync(root)) {
    if (options.missing === "planned-empty") return [];
    throw new Error(`Architecture guard scan root does not exist: ${root}`);
  }

  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    const fullPath = resolve(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath, options));
    } else if (entry.isFile() && extensions.includes(extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

export function repoRelative(path: string): string {
  return relative(REPO_ROOT, path).replaceAll("\\", "/");
}

export function gitVisibleFiles(paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  return execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...paths],
    { cwd: REPO_ROOT, encoding: "utf8" },
  ).trim().split("\n").filter(Boolean).sort();
}

export interface CountAllowlistEntry {
  readonly count: number;
  readonly reason: string;
}

export type CountAllowlist = Readonly<Record<string, CountAllowlistEntry>>;

export interface CountAllowlistMessages {
  readonly unallowlisted: (file: string, count: number) => string;
  readonly changed: (file: string, expected: number, actual: number) => string;
  readonly stale: (file: string, expected: number) => string;
}

export function auditCountAllowlist(
  found: ReadonlyMap<string, number>,
  allowlist: CountAllowlist,
  messages: CountAllowlistMessages,
): string[] {
  const violations: string[] = [];

  for (const [file, count] of found) {
    const entry = allowlist[file];
    if (!entry) {
      violations.push(messages.unallowlisted(file, count));
      continue;
    }
    if (entry.count !== count) {
      violations.push(messages.changed(file, entry.count, count));
    }
  }

  for (const [file, entry] of Object.entries(allowlist)) {
    if (!found.has(file)) violations.push(messages.stale(file, entry.count));
    if (!entry.reason.trim()) {
      violations.push(`${file}: allowlist reason must be non-empty.`);
    }
    if (!Number.isInteger(entry.count) || entry.count <= 0) {
      violations.push(`${file}: allowlist count must be a positive integer.`);
    }
  }

  return violations;
}
