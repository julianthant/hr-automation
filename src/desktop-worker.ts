export { launchBrowser } from "./infra/browser/launch.js";

if (import.meta.main) await import("@hr-automation/worker");
