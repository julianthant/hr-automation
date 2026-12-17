import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { fillFinalTransactions } from "@hr-automation/systems/kuali";
import type { JobSummaryData } from "@hr-automation/systems/ucpath";

/**
 * Body of the `ucpath-job-summary` step.
 * Fills Kuali department + payroll from UCPath Job Summary data.
 */
export async function runUcpathJobSummary(
  kualiPage: Page,
  jobSummaryData: JobSummaryData,
  eid: string,
): Promise<void> {
  const t0 = Date.now();
  log.debug(`[Step: ucpath-job-summary] START eid='${eid}'`);
  log.step("[Kuali] Filling department + payroll from UCPath Job Summary...");
  await fillFinalTransactions(kualiPage, {
    department: jobSummaryData.departmentDescription,
    deptId: jobSummaryData.deptId,
    payrollTitleCode: jobSummaryData.jobCode,
    payrollTitle: jobSummaryData.jobDescription,
  });
  log.success("[Kuali] Department + payroll filled");
  log.step(
    `[Step: ucpath-job-summary] END took=${Date.now() - t0}ms `
    + `dept='${jobSummaryData.departmentDescription ?? ""}' `
    + `jobCode='${jobSummaryData.jobCode ?? ""}' `
    + `payrollTitle='${jobSummaryData.jobDescription ?? ""}'`,
  );
}
