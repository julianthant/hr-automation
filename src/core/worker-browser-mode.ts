import type { BrowserMode } from "@hr-automation/contracts/run-launch";

// Each daemon authenticates before its first claim and owns one browser
// session until shutdown. Legacy tasks and workers are always headed.
function browserMode(value: unknown): BrowserMode {
  if (value === undefined || value === "headed") return "headed";
  if (value === "headless") return value;
  throw new Error("Invalid worker browser mode.");
}

export function workerBrowserMode(): BrowserMode {
  return browserMode(process.env.HRAUTO_WORKER_BROWSER_MODE);
}

export function taskBrowserMode(input: unknown): BrowserMode {
  const record = input as { __runtimeOptions?: { browserMode?: unknown } } | null;
  return browserMode(record?.__runtimeOptions?.browserMode);
}
