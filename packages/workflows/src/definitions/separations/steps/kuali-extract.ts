import type { Dialog } from "playwright";
import { log } from "@hr-automation/tracker/log";
import {
  openActionList,
  clickDocument,
  extractSeparationData,
  isVoluntaryTermination,
} from "@hr-automation/systems/kuali";
import { displayPersonName } from "@hr-automation/domain/identity/person-name";
import type { Ctx } from "@hr-automation/runtime/kernel/types";

export async function runKualiExtract(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  docId: string,
): Promise<Awaited<ReturnType<typeof extractSeparationData>>> {
  const t0 = Date.now();
  log.debug(`[Step: kuali-extraction] START docId='${docId}'`);
  const ucpathPage = await ctx.page("ucpath");
  const dialogHandler = (d: Dialog) => d.accept().catch(() => {});
  ucpathPage.on("dialog", dialogHandler);
  const kualiPage = await ctx.page("kuali");
  try {
    await openActionList(kualiPage);
    await clickDocument(kualiPage, docId);
    const result = await extractSeparationData(kualiPage);
    result.employeeName = displayPersonName(result.employeeName);
    ctx.updateData({
      name: result.employeeName,
      eid: result.eid,
      rawTerminationType: result.terminationType,
      separationDate: result.separationDate,
      lastDayWorked: result.lastDayWorked,
      terminationType: isVoluntaryTermination(result.terminationType) ? "Vol" : "Invol",
    });
    ctx.recordData([
      { direction: "read", field: "name", label: "Employee Name", value: result.employeeName, system: "Kuali" },
      { direction: "read", field: "eid", label: "EID", value: result.eid, system: "Kuali" },
      { direction: "read", field: "terminationType", label: "Termination Type", value: result.terminationType, system: "Kuali" },
      { direction: "read", field: "separationDate", label: "Separation Date", value: result.separationDate, system: "Kuali" },
      { direction: "read", field: "lastDayWorked", label: "Last Day Worked", value: result.lastDayWorked, system: "Kuali" },
    ]);
    log.step(
      `[Step: kuali-extraction] END took=${Date.now() - t0}ms `
      + `employeeName='${result.employeeName}' eid='${result.eid}' `
      + `lastDayWorked='${result.lastDayWorked}' separationDate='${result.separationDate}'`,
    );
    return result;
  } finally {
    ucpathPage.off("dialog", dialogHandler);
  }
}
