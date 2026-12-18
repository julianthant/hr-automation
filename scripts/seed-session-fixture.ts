import { mkdirSync } from "node:fs";
import {
  emitWorkflowStart,
  emitSessionCreate,
  emitBrowserLaunch,
  emitAuthComplete,
  emitBrowserHealth,
  emitItemStart,
  emitStepChange,
  emitDaemonPhase,
  type BrowserHealthStatus,
} from "@hr-automation/tracker/session-events";
import { sessionsDir } from "@hr-automation/tracker/paths";

const dir = process.argv[2] ?? "generated/.dashboard-preview/tracker";
mkdirSync(sessionsDir(dir), { recursive: true });

type Health = [status: BrowserHealthStatus, reason: string | undefined, url: string | undefined, paused: boolean];

function seedBrowser(instance: string, sessionId: string, sysId: string, sysLabel: string, seq: Health[]): void {
  emitBrowserLaunch(instance, sessionId, sysId, sysLabel, dir);
  emitAuthComplete(instance, sysId, sysLabel, dir);
  for (const [status, reason, url, paused] of seq) {
    emitBrowserHealth(instance, sysId, sysLabel, status, reason, dir, url, paused);
  }
}

const UCPATH_OK = "https://ucpath.universityofcalifornia.edu/psc/ucphrprd/EMPLOYEE/HRMS/c/NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL";
const CRM_OK = "https://crickportal-ext.bfs.ucsd.edu/apex/case";
const KUALI_OK = "https://kualibuild.com/app/builder/app/run";
const SSO = "https://a5.ucsd.edu/idp/profile/SAML2/Redirect/SSO";

const sep = "Separation 1";
emitWorkflowStart(sep, dir);
emitSessionCreate(sep, "1", dir);
seedBrowser(sep, "1", "ucpath", "UCPath", [["healthy", undefined, UCPATH_OK, false]]);
seedBrowser(sep, "1", "crm", "CRM", [
  ["healthy", undefined, CRM_OK, false],
  ["refreshing", undefined, CRM_OK, false],
  ["unhealthy", "page unresponsive (execution context lost)", CRM_OK, false],
  ["failed", "session expired — re-auth needed", SSO, false],
]);
seedBrowser(sep, "1", "kuali", "Kuali", [["refreshing", undefined, KUALI_OK, false]]);
seedBrowser(sep, "1", "new-kronos", "Kronos", [
  ["unhealthy", "page unresponsive (auto-recovery paused)", "https://kronos.ucsd.edu/wfc/navigator", true],
]);
emitItemStart(sep, "10012345", dir, "run-sep-1", "os-143012-a3f1");
emitStepChange(sep, "fill-form", dir);

const pl = "Person Lookup 1";
emitWorkflowStart(pl, dir);
emitSessionCreate(pl, "1", dir);
seedBrowser(pl, "1", "ucpath", "UCPath", [["healthy", undefined, UCPATH_OK, false]]);
seedBrowser(pl, "1", "crm", "CRM", [["healthy", undefined, CRM_OK, false]]);
emitDaemonPhase(pl, "idle", dir);

console.log(
  `[seed-session-fixture] seeded → ${dir} (workflow_start.pid=${process.pid}). ` +
    `Boot the dashboard against HRAUTO_TRACKER_DIR=${dir}; kill this process when done.`,
);

setInterval(() => {}, 1 << 30);
