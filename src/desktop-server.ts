import { paths } from "./desktop-profile.js";
import { join } from "node:path";
import { createDashboardServer } from "@hr-automation/server/listener";
import { resolveWorkerCommand } from "@hr-automation/runtime/daemon/worker-launch";

declare const __HRAUTO_DESKTOP_DIR__: string;

export function startDesktopServer(port: number) {
  resolveWorkerCommand("--validate");
  return createDashboardServer({
    workflow: "all",
    host: "127.0.0.1",
    port,
    noClean: true,
    dir: paths.tracker,
    repoRoot: paths.profile,
    staticDir: join(__HRAUTO_DESKTOP_DIR__, "../dashboard"),
  });
}

if (import.meta.main) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Start the packaged dashboard through HRAutomation.exe.");
  }
  startDesktopServer(port).on("error", error => {
    throw error;
  });
}
