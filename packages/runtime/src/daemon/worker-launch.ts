import { statSync } from "node:fs";
import { join, resolve } from "node:path";

declare const __HRAUTO_DESKTOP_DIR__: string;

export function resolveWorkerCommand(workflow: string) {
  if (typeof __HRAUTO_DESKTOP_DIR__ !== "undefined") {
    const worker = join(__HRAUTO_DESKTOP_DIR__, "worker.mjs");
    if (!statSync(worker, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Missing desktop worker at ${worker}. Run npm run build:desktop-worker or repair the desktop installation.`);
    }
    return { command: process.execPath, args: [worker, workflow] };
  }
  const args = ["apps/worker/src/main.ts", workflow];
  return process.platform === "win32"
    ? { command: process.execPath, args: ["--disable-warning=DEP0205", "--import", "tsx", ...args] }
    : { command: resolve("node_modules/.bin/tsx"), args };
}
