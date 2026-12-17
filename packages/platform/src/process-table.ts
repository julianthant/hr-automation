import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";

export interface ProcessRow {
  pid: number;
  ppid: number;
  exe: string | null;
}

interface RawCimRow {
  ProcessId?: unknown;
  ParentProcessId?: unknown;
  ExecutablePath?: unknown;
}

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

export function listWindowsChildPids(parentPid: number): number[] {
  if (!Number.isInteger(parentPid) || parentPid <= 0) return [];
  return readWindowsProcessTable(`ParentProcessId=${parentPid}`).map((r) => r.pid);
}

export function isPlaywrightChromiumExe(exe: string | null): boolean {
  if (!exe) return false;
  const p = exe.replace(/\//g, "\\").toLowerCase();
  if (!p.includes("\\ms-playwright\\")) return false;
  return p.endsWith("\\chrome.exe") || p.endsWith("\\chrome-headless-shell.exe") || p.endsWith("\\headless_shell.exe");
}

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
    if (!parentIsOwner && parent.exe !== null) out.push(r.pid);
  }
  return out;
}
