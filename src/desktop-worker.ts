import "./desktop-profile.js";

export { getTimekeeperName, getJobEndDate, PATHS } from "@hr-automation/services/config";
export { buildCrmDocumentDownloadPath, downloadCrmIdocsDocuments } from "./systems/crm/idocs-download.js";
export { resolveArchivePath } from "./workflows/crm-doc-download/workflow.js";
export { appendI9CheckTrackerRow } from "@hr-automation/services/workbooks/i9-check-tracker";
export { saveRoster } from "./workflows/sharepoint-download/download.js";
export { launchBrowser } from "@hr-automation/browser/launch";

if (import.meta.main) await import("@hr-automation/worker");
