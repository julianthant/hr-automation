import "./desktop-profile.js";

export { getTimekeeperName, getJobEndDate, PATHS } from "./config.js";
export { buildCrmDocumentDownloadPath, downloadCrmIdocsDocuments } from "./systems/crm/idocs-download.js";
export { resolveArchivePath } from "./workflows/crm-doc-download/workflow.js";
export { appendI9CheckTrackerRow } from "./tracker/exports/i9-check-tracker.js";
export { saveRoster } from "./workflows/sharepoint-download/download.js";
export { launchBrowser } from "./infra/browser/launch.js";

if (import.meta.main) await import("@hr-automation/worker");
