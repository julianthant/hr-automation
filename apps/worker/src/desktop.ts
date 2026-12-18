import "@hr-automation/platform/desktop-profile";

export { getTimekeeperName, getJobEndDate, PATHS } from "@hr-automation/services/config";
export { buildCrmDocumentDownloadPath, downloadCrmIdocsDocuments } from "@hr-automation/systems/crm/idocs-download";
export { resolveArchivePath } from "@hr-automation/workflows/crm-doc-download/workflow";
export { appendI9CheckTrackerRow } from "@hr-automation/services/workbooks/i9-check-tracker";
export { saveRoster } from "@hr-automation/workflows/sharepoint-download/download";
export { launchBrowser } from "@hr-automation/browser/launch";

if (import.meta.main) await import("./main.js");
