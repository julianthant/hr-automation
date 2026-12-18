import { basename } from "node:path";

const budgets = {
  component: [200, 350],
  hook: [100, 200],
  route: [150, 250],
  service: [250, 400],
  workflow: [300, 500],
  utility: [150, 250],
  test: [300, 600],
  module: [250, 500],
  function: [30, 60],
} as const;

export type Budget = keyof typeof budgets;
export type Finding = { line: number; key: string; message: string; size?: number };

export function fileBudget(path: string): Budget | undefined {
  const name = basename(path);
  if (path.startsWith("tests/") || /\.(test|spec)\.[mc]?[jt]sx?$/.test(name)) return "test";
  if (/(^|\/)generated\//.test(path) || /\.generated\./.test(name)) return;
  if (/^(?:(?:temp_)?src\/systems|packages\/systems\/src)\/[^/]+\/selectors\.ts$/.test(path)) return;
  if (path === "apps/dashboard/src/components/dev/rebuild-demo/demo-data.ts") return;
  if (/^use[A-Z-]/.test(name) || path.includes("/hooks/")) return "hook";
  if (path.includes("/routes/")) return "route";
  if (/\.[jt]sx$/.test(name)) return "component";
  if (path.includes("/utils/") || /^utils?\./.test(name)) return "utility";
  if (path.includes("/services/") || path.startsWith("packages/workflows/src/forms/")) return "service";
  if (path.includes("/workflows/")) return "workflow";
  return "module";
}

export function measure(
  findings: Finding[], kind: Budget, line: number, size: number, name = "file",
): void {
  const [target, limit] = budgets[kind];
  if (size > limit) findings.push({
    line, size, key: kind + ":" + name,
    message: name + " spans " + size + " lines (target " + target + ", limit " + limit + ")",
  });
}

export function regressions(before: Finding[], after: Finding[]): Finding[] {
  const existing = new Map<string, number[]>();
  for (const item of before) {
    if (item.key.startsWith("comment:") || item.key.startsWith("effect:")) continue;
    const list = existing.get(item.key) ?? [];
    list.push(item.size ?? 0);
    existing.set(item.key, list);
  }
  for (const sizes of existing.values()) sizes.sort((a, b) => b - a);
  return after.filter(item => {
    const sizes = existing.get(item.key);
    const index = sizes?.findLastIndex(size => size >= (item.size ?? 0)) ?? -1;
    if (index < 0) return true;
    sizes?.splice(index, 1);
    return false;
  });
}
