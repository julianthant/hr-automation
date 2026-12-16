import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";

/**
 * Windows process-table access (no `pgrep`/`ps` on win32).
 *
 * Reads `Win32_Process` through PowerShell's `Get-CimInstance`, which needs NO
 * administrator rights to list the current user's processes (ExecutablePath
 * comes back null only for other users' / elevated processes — never ours).
 * Used for the same three jobs `pgrep`/`ps` do on macOS/Linux: diffing the
 * Chromium child a browser launch created, enumerating a wedged browser's
 * descendant tree for a hard kill, and sweeping orphaned Playwright Chromium.
 *
 * Every caller treats this as best-effort (as the POSIX paths do): a query
 * failure throws here and each caller degrades the same way its `pgrep`
 * counterpart does when `pgrep` fails.
 */

export interface ProcessRow {
  pid: number;
  ppid: number;
  /** Absolute executable path, or null when Windows withholds it. */
  exe: string | null;
}

interface RawCimRow {
  ProcessId?: unknown;
  ParentProcessId?: unknown;
  ExecutablePath?: unknown;
}

/** Pure: parse `ConvertTo-Json -Compress` output (object, array, or empty). */
export function parseWindowsProcessJson(text: string): ProcessRow[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as RawCimRow | RawCimRow[];
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const out: ProcessRow[] = [];
  for (const r of rows) {
    const pid = Number(r.ProcessId);
    const ppid = Number(r.ParentProcessId);
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid)) continue;
    out.push({ pid, ppid, exe: typeof r.ExecutablePath === "string" ? r.ExecutablePath : null });
  }
  return out;
}

/**
 * Snapshot `Win32_Process`, optionally narrowed by a WQL filter (e.g.
 * `ParentProcessId=1234`). Throws on any query failure.
 */
function windowsQuery(wqlFilter?: string): string {
  const filterArg = wqlFilter ? ` -Filter "${wqlFilter}"` : "";
  const command =
    `Get-CimInstance Win32_Process${filterArg} | ` +
    `Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress`;
  return command;
}

export async function readWindowsProcessTableAsync(parent?: number): Promise<ProcessRow[]> {
  if (parent !== undefined && (!Number.isInteger(parent) || parent <= 0)) return [];
  const command = windowsQuery(parent === undefined ? undefined : "ParentProcessId=" + parent);
  const result = await promisify(execFile)("powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command], { timeout: 15_000, windowsHide: true });
  return parseWindowsProcessJson(result.stdout);
}

export function readWindowsProcessTable(wqlFilter?: string): ProcessRow[] {
  const command = windowsQuery(wqlFilter);
  const out = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command],
    { stdio: ["ignore", "pipe", "ignore"], timeout: 15_000, windowsHide: true },
  ).toString();
  return parseWindowsProcessJson(out);
}

/** Direct children of `parentPid` (Windows). */
export function listWindowsChildPids(parentPid: number): number[] {
  if (!Number.isInteger(parentPid) || parentPid <= 0) return [];
  return readWindowsProcessTable(`ParentProcessId=${parentPid}`).map((r) => r.pid);
}

/**
 * Pure: is `exe` a Playwright-managed Chromium binary? Matches the
 * `ms-playwright` cache (full Chromium and headless shell) and never a
 * user-installed Google Chrome / Edge.
 */
export function isPlaywrightChromiumExe(exe: string | null): boolean {
  if (!exe) return false;
  const p = exe.replace(/\//g, "\\").toLowerCase();
  if (!p.includes("\\ms-playwright\\")) return false;
  return p.endsWith("\\chrome.exe") || p.endsWith("\\chrome-headless-shell.exe") || p.endsWith("\\headless_shell.exe");
}

/**
 * Pure: pick orphaned Playwright Chromium processes from a table snapshot.
 *
 * Windows never re-parents an orphan, so "orphaned" means its recorded parent
 * is gone — OR that pid was since REUSED by an unrelated process (anything
 * other than a Node runtime or another Playwright Chromium). A Chromium whose
 * parent is a live Node (a running daemon / playwright-cli) or a live
 * Playwright Chromium (a renderer under its browser) is left alone.
 */
export function selectOrphanedPlaywrightChromium(rows: ProcessRow[], selfPid: number): number[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const out: number[] = [];
  for (const r of rows) {
    if (r.pid === selfPid || !isPlaywrightChromiumExe(r.exe)) continue;
    const parent = byPid.get(r.ppid);
    if (!parent) {
      out.push(r.pid);
      continue;
    }
    const parentExe = (parent.exe ?? "").toLowerCase();
    const parentIsOwner = parentExe.endsWith("\\node.exe") || isPlaywrightChromiumExe(parent.exe);
    // Unknown exe (null) — can't prove reuse; leave it alone (fail-safe: never
    // kill a browser we can't prove is orphaned).
    if (!parentIsOwner && parent.exe !== null) out.push(r.pid);
  }
  return out;
}
