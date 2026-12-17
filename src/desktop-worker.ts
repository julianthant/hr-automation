import "./desktop-profile.js";

export { getTimekeeperName, getJobEndDate, PATHS } from "@hr-automation/services/config";
export { buildCrmDocumentDownloadPath, downloadCrmIdocsDocuments } from "@hr-automation/systems/crm/idocs-download";
export { resolveArchivePath } from "./workflows/crm-doc-download/workflow.js";
export { appendI9CheckTrackerRow } from "@hr-automation/services/workbooks/i9-check-tracker";
export { saveRoster } from "./workflows/sharepoint-download/download.js";
export { launchBrowser } from "@hr-automation/browser/launch";

if (import.meta.main) await import("@hr-automation/worker");
