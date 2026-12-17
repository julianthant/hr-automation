import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { readFileSync } from "node:fs";
import ts from "typescript";

interface Workspace {
  name: string;
  private: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  exports?: string | Record<string, string>;
}

type Registry = Map<string, Workspace>;

export function workspaceRegistry(files: string[]): Registry {
  const registry: Registry = new Map();
  for (const file of files.filter(path => /^(apps|packages)\/[^/]+\/package\.json$/.test(path))) {
    const root = posix.dirname(file);
    const manifest = JSON.parse(readFileSync(file, "utf8")) as Workspace;
    if (!manifest.private || manifest.name !== "@hr-automation/" + posix.basename(root)) {
      throw new Error(file + " must declare a private, scoped workspace matching its directory");
    }
    if ([...registry.values()].some(item => item.name === manifest.name)) {
      throw new Error("Duplicate workspace name " + manifest.name);
    }
    registry.set(root, manifest);
  }
  return registry;
}

function packageName(specifier: string): string {
  return specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

function isPublic(manifest: Workspace, specifier: string): boolean {
  const key = "." + specifier.slice(manifest.name.length);
  const entries = manifest.exports;
  return typeof entries === "string" ? key === "." : !!entries && Object.hasOwn(entries, key);
}

const legacyImports = new Map<string, string[]>([
  ["apps/dashboard/src/main.tsx", [
    "src/dashboard/App.js", "src/dashboard/lib/operator-auth.js", "src/dashboard/index.css",
  ]],
  ["apps/server/src/dashboard.ts", [
    "src/cli-helpers.js", "src/services/capture/ngrok.js",
  ]],
  ["apps/server/src/server.ts", ["src/dashboard-runtime.js"]],
  ["apps/worker/src/main.ts", [
    "src/core/daemon/daemon.js", "src/core/workflow-loaders.js",
  ]],
]);

export function violation(file: string, specifier: string, registry: Registry): string | undefined {
  const root = file.split("/").slice(0, 2).join("/");
  const source = registry.get(root);
  if (!source) return "Missing workspace manifest";
  if (specifier.startsWith(".")) {
    const destination = posix.join(posix.dirname(file), specifier);
    if (destination.startsWith(root + "/")) return;
    if (legacyImports.get(file)?.includes(destination)) return;
    return "Relative import escapes the workspace";
  }
  if (root === "packages/tracker" && /^(?:@hono\/|hono\b|react\b|playwright\b|(?:node:)?(?:child_process|worker_threads|http|https)$)/.test(specifier)) {
    return "Keep HTTP, UI and workflow execution outside tracker persistence";
  }
  if (root === "apps/server" && (specifier === "@hr-automation/platform/sqlite" ||
      (specifier.startsWith("@hr-automation/tracker/") && specifier !== "@hr-automation/tracker/log"))) {
    return "Keep persistence outside the HTTP server";
  }
  if (isBuiltin(specifier)) {
    if (root === "apps/server" && ["sqlite", "child_process", "worker_threads"].includes(specifier.replace(/^node:/, ""))) {
      return "Keep persistence and worker execution outside the HTTP server";
    }
    if (file === "apps/dashboard/vite.config.ts" && specifier === "node:path") return;
    if (["packages/domain", "packages/contracts", "packages/ui", "apps/dashboard"].includes(root)) {
      return "Node built-in in a portable workspace";
    }
    return;
  }
  if (specifier === "vitest" && file.endsWith(".test.ts")) return;
  const name = packageName(specifier);
  const target = [...registry.entries()].find(([, manifest]) => manifest.name === name);
  if (target?.[0].startsWith("apps/")) return "Applications cannot be imported";
  if (target && !isPublic(target[1], specifier)) return "Use an exported package entry";
  if (name.startsWith("@hr-automation/") && !target) return "Unknown internal workspace";
  const tooling = file === "apps/dashboard/vite.config.ts" ||
    (file === "apps/server/src/dashboard.ts" && specifier === "vite");
  if (tooling && !target && source.devDependencies?.[name]) return;
  if (!source.dependencies?.[name]) return "Declare the dependency in " + root + "/package.json";
  if (root === "packages/domain") return "Domain rules must stay independent";
}

export function workspaceErrors(files: string[]): string[] {
  const registry = workspaceRegistry(files);
  const errors: string[] = [];
  for (const file of files.filter(path => /\.[cm]?[jt]sx?$/.test(path))) {
    const source = readFileSync(file, "utf8");
    for (const ref of ts.preProcessFile(source, true, true).importedFiles) {
      const issue = violation(file, ref.fileName, registry);
      if (issue) errors.push(file + " imports " + ref.fileName + " — " + issue);
    }
  }
  const active = new Set<string>();
  const done = new Set<string>();
  function visit(manifest: Workspace): void {
    if (active.has(manifest.name)) {
      errors.push("Workspace cycle through " + manifest.name);
      return;
    }
    if (done.has(manifest.name)) return;
    active.add(manifest.name);
    for (const target of registry.values()) {
      if (manifest.dependencies?.[target.name]) visit(target);
    }
    active.delete(manifest.name);
    done.add(manifest.name);
  }
  for (const manifest of registry.values()) visit(manifest);
  return errors;
}
