import { spawn, type ChildProcess } from "node:child_process";
import { log } from "@hr-automation/tracker/log";

export interface NgrokTunnel {
  url: string;
  stop: () => void;
}

export interface StartNgrokTunnelOptions {
  timeoutMs?: number;
  url?: string;
}

export function extractNgrokTunnelUrl(text: string): string | undefined {
  for (const raw of text.split(/\r?\n/)) {
    const parsed = parseNgrokJsonLine(raw);
    if (!parsed) continue;
    const record = parsed as { msg?: unknown; url?: unknown };
    if (
      record.msg === "started tunnel" &&
      typeof record.url === "string" &&
      /^https?:\/\//i.test(record.url)
    ) {
      return record.url.replace(/\/+$/, "");
    }
  }
  return undefined;
}

export function extractNgrokError(text: string): string | undefined {
  let latest: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const parsed = parseNgrokJsonLine(raw);
    if (!parsed) continue;
    const record = parsed as { err?: unknown; lvl?: unknown; msg?: unknown };
    if (typeof record.err !== "string" || record.err === "<nil>") continue;
    if (record.lvl === "eror" || record.lvl === "crit" || record.msg === "command failed") {
      latest = summarizeNgrokError(record.err);
    }
  }
  return latest;
}

function parseNgrokJsonLine(raw: string): unknown {
  const line = raw.trim();
  if (!line) return null;
  try {
    const parsed: unknown = JSON.parse(line);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function summarizeNgrokError(value: string): string {
  const oneLine = value.replace(/\s+/g, " ").trim();
  return oneLine.length > 400 ? `${oneLine.slice(0, 397)}...` : oneLine;
}

export function startNgrokTunnel(
  port: number,
  opts: StartNgrokTunnelOptions = {},
): Promise<NgrokTunnel | null> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  return new Promise((resolve) => {
    const args = [
      "http",
      String(port),
      "--log",
      "stdout",
      "--log-format",
      "json",
      "--log-level",
      "info",
    ];
    if (opts.url) args.push("--url", opts.url);

    let child: ChildProcess;
    try {
      child = spawn("ngrok", args, {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      resolve(null);
      return;
    }

    observeTunnel(child, timeoutMs, resolve);
  });
}

function observeTunnel(child: ChildProcess, timeoutMs: number, resolve: (value: NgrokTunnel | null) => void) {
  let buf = "";
  let lastError: string | undefined;
  let settled = false;
  let stopping = false;
  const timer = setTimeout(() => finish(null), timeoutMs);

  function stopChild(): void {
    stopping = true;
    try {
      child.kill();
    } catch { return }
  }

  function finish(result: NgrokTunnel | null): void {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    child.stdout?.removeAllListeners("data");
    child.stderr?.removeAllListeners("data");
    if (result) {
      child.stdout?.resume();
      child.stderr?.resume();
      child.on("exit", (code) => {
        if (!stopping) {
          log.warn(
            `capture ngrok: process exited (code ${code ?? "?"}) — QR links will stop working`,
          );
        }
      });
    } else {
      if (lastError) {
        log.warn(`capture ngrok: ${lastError}`);
      }
      stopChild();
    }
    resolve(result);
  }

  const onData = (chunk: Buffer): void => {
    buf += chunk.toString();
    lastError = extractNgrokError(buf) ?? lastError;
    const url = extractNgrokTunnelUrl(buf);
    if (url) {
      finish({ url, stop: stopChild });
    }
  };

  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  child.on("error", () => finish(null));
  child.on("exit", () => finish(null));
}
