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
  ["apps/server/src/server.ts", ["src/dashboard-runtime.js"]],
]);

function adapterViolation(root: string, file: string, specifier: string) {
  if (root === "packages/tracker" && /^(?:@hono\/|hono\b|react\b|playwright\b|(?:node:)?(?:child_process|worker_threads|http|https)$)/.test(specifier)) {
    return "Keep HTTP, UI and workflow execution outside tracker persistence";
  }
  if (root === "apps/server" && specifier.startsWith("@hr-automation/services/") &&
      !(file === "apps/server/src/dashboard.ts" && ["@hr-automation/services/cli", "@hr-automation/services/capture/ngrok"].includes(specifier))) {
    return "Compose operational services outside HTTP routes";
  }
  if (root === "apps/server" && (specifier === "@hr-automation/platform/sqlite" ||
      (specifier.startsWith("@hr-automation/tracker/") && specifier !== "@hr-automation/tracker/log"))) {
    return "Keep persistence outside the HTTP server";
  }
  if (["packages/operations", "packages/workflows"].includes(root) && /^(?:(?:node:)?https?$|@hono\/|hono\b|react\b)/.test(specifier)) {
    return "Keep HTTP and UI outside workflow operations";
  }
}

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
  const issue = adapterViolation(root, file, specifier);
  if (issue) return issue;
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
  if (root === "packages/runtime" && ![
    "@hr-automation/contracts", "@hr-automation/domain", "@hr-automation/platform",
    "@hr-automation/tracker", "playwright", "zod",
  ].includes(name)) return "Keep concrete adapters outside the runtime";
  if (name === "@hr-automation/systems" && ["packages/browser", "packages/services", "packages/platform", "packages/tracker"].includes(root)) {
    return "Keep concrete system adapters outside shared services";
  }
  if (name === "@hr-automation/workflows" && !["packages/operations", "apps/worker"].includes(root)) {
    return "Keep workflow definitions in the worker and operations";
  }
  if (name === "@hr-automation/operations") return "Keep operations in dashboard composition";
  if (root === "packages/systems" && name === "@hr-automation/runtime") return "Keep workflow execution outside system adapters";
  const tooling = file === "apps/dashboard/vite.config.ts" ||
    (file === "apps/server/src/dashboard.ts" && specifier === "vite");
  if (tooling && !target && source.devDependencies?.[name]) return;
  if (!source.dependencies?.[name]) return "Declare the dependency in " + root + "/package.json";
  if (root === "apps/dashboard" && target && !["packages/domain", "packages/contracts"].includes(target[0])) {
    return "Keep server dependencies outside the dashboard";
  }
  if (root === "packages/contracts" && !["zod", "@hr-automation/domain"].includes(name)) {
    return "Contracts may only depend on domain and Zod";
  }
  if (root === "packages/domain") return "Domain rules must stay independent";
}

export function runtimeErrors(file: string, source: string): string[] {
  const errors: string[] = [];
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node) && /^(playwright|zod)(\/|$)/.test(node.text)) {
      const parent = node.parent;
      if (ts.isImportDeclaration(parent) && parent.importClause?.isTypeOnly) return;
      if (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) return;
      errors.push(file + " must import only types from " + node.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return errors;
}

export function workspaceErrors(files: string[]): string[] {
  const registry = workspaceRegistry(files);
  const errors: string[] = [];
  for (const file of files.filter(path => /\.[cm]?[jt]sx?$/.test(path))) {
    const source = readFileSync(file, "utf8");
    if (file.startsWith("packages/runtime/")) errors.push(...runtimeErrors(file, source));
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

function localPath(file: string, specifier: string): string | undefined {
  const path = specifier.split(/[?#]/)[0].replaceAll("\\", "/");
  if (path.startsWith("@/")) return posix.join("src/dashboard", path.slice(2));
  if (path.startsWith(".")) return posix.join(posix.dirname(file), path);
}

const dashboard = /^(?:src\/dashboard|apps\/dashboard|@hr-automation\/dashboard)(?:\/|$)/;

export function dashboardErrors(sources: Map<string, string>, registry: Registry): string[] {
  const errors: string[] = [];
  const imports = new Map<string, string[]>();
  const browser = new Set<string>();
  for (const [file, source] of sources) {
    const refs = ts.preProcessFile(source, true, true).importedFiles;
    imports.set(file, refs.map(ref => ref.fileName));
    if (dashboard.test(file)) browser.add(file);
    else for (const { fileName } of refs) {
      const local = localPath(file, fileName);
      const target = registry.get("packages/" + posix.basename(packageName(fileName)));
      if (local?.startsWith("packages/") || (fileName.startsWith("@hr-automation/") && target && !isPublic(target, fileName))) {
        errors.push(file + " must use a public package entry for " + fileName);
      }
      if (dashboard.test(localPath(file, fileName) ?? fileName)) {
        errors.push(file + " imports the dashboard through " + fileName);
      }
    }
  }
  for (const file of browser) {
    for (const name of imports.get(file) ?? []) {
      const local = localPath(file, name);
      if (local?.startsWith("src/dashboard/")) continue;
      if (local?.startsWith("src/domain/")) {
        const module = local.replace(/\.[cm]?[jt]sx?$/, "");
        const target = [module + ".ts", module + ".tsx", module + ".js", module + "/index.ts"].find(path => imports.has(path));
        if (target) {
          browser.add(target);
          continue;
        }
      }
      if (local || isBuiltin(name) || /^(?:node:|playwright(?:-core)?\b|@napi-rs\/|better-sqlite3\b)/.test(name)) {
        errors.push(file + " imports " + name + " outside browser code");
      } else if (name.startsWith("@hr-automation/") && name !== "@hr-automation/dashboard") {
        const workspace = packageName(name);
        const target = registry.get("packages/" + posix.basename(workspace));
        if (!target || !["domain", "contracts"].includes(posix.basename(workspace)) ||
            !registry.get("apps/dashboard")?.dependencies?.[workspace] || !isPublic(target, name)) {
          errors.push(file + " must use a portable public entry for " + name);
        }
      }
    }
  }
  return errors;
}
