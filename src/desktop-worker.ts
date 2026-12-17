import "./desktop-profile.js";

export { getTimekeeperName, getJobEndDate, PATHS } from "./config.js";
export { launchBrowser } from "./infra/browser/launch.js";

if (import.meta.main) await import("@hr-automation/worker");
