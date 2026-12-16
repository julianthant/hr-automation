import { join } from "node:path";
import { desktopPaths } from "@hr-automation/platform/paths";
import { createDashboardServer } from "./tracker/dashboard.js";
import { resolveWorkerCommand } from "./core/daemon/worker-launch.js";

declare const __HRAUTO_DESKTOP_DIR__: string;

const port = Number(process.argv[2]);
if (!process.env.HRAUTO_DESKTOP_DATA || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Start the packaged dashboard through HRAutomation.exe.");
}
const paths = desktopPaths(process.env.HRAUTO_DESKTOP_DATA);
if (process.env.HRAUTO_TRACKER_DIR !== paths.tracker || process.cwd() !== paths.profile) {
  throw new Error("The desktop profile or tracker path is inconsistent. Restart HRAutomation.exe.");
}
resolveWorkerCommand("--validate");
createDashboardServer({
  workflow: "all",
  host: "127.0.0.1",
  port,
  noClean: true,
  dir: paths.tracker,
  repoRoot: paths.profile,
  staticDir: join(__HRAUTO_DESKTOP_DIR__, "../dashboard"),
}).on("error", error => {
  throw error;
});
