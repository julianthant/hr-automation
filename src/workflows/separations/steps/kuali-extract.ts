import type { Dialog } from "playwright";
import { log } from "@hr-automation/tracker/log";
import {
  openActionList,
  clickDocument,
  extractSeparationData,
  isVoluntaryTermination,
} from "../../../systems/kuali/index.js";
import { displayPersonName } from "@hr-automation/domain/identity/person-name";
import type { Ctx } from "@hr-automation/runtime/kernel/types";

/**
 * Body of the `kuali-extraction` step.
 * Opens the Kuali action list, clicks the given docId, extracts separation
 * data, and calls ctx.updateData with extracted fields.
 */
export async function runKualiExtract(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  docId: string,
): Promise<Awaited<ReturnType<typeof extractSeparationData>>> {
  const t0 = Date.now();
  log.debug(`[Step: kuali-extraction] START docId='${docId}'`);
  // Auto-dismiss PeopleSoft dialogs on UCPath — important when a previous
  // doc's transaction leaves a confirmation modal up (batch mode state).
  // Registered per-invocation and removed in finally so batch mode doesn't
  // stack N handlers on the same long-lived page.
  //
  // ORDER MATTERS: acquire the UCPath page FIRST, then Kuali. The kernel's
  // end-of-step audit screenshot captures the LAST system this step touched
  // (`Session.pageAccess()`), and this step's subject is the Kuali separation
  // document — the UCPath page is touched only to attach this dialog handler
  // and is never navigated here. Acquiring UCPath last made every
  // `kuali-extraction` step shot capture an idle UCPath Search/Match page
  // instead of the Kuali doc (2026-07-31: 18 byte-identical useless captures
  // in one batch). Keep `ctx.page("kuali")` as the final page acquisition.
  const ucpathPage = await ctx.page("ucpath");
  const dialogHandler = (d: Dialog) => d.accept().catch(() => {});
  ucpathPage.on("dialog", dialogHandler);
  const kualiPage = await ctx.page("kuali");
  try {
    await openActionList(kualiPage);
    await clickDocument(kualiPage, docId);
    const result = await extractSeparationData(kualiPage);
    // Kuali stores the name ALL-CAPS "LAST,FIRST M" (e.g. "NAKAGAWA,MATTHEW K").
    // Normalize to the standard "Last, First M" display convention used
    // everywhere else (dashboard header, comments, identity-check name compare).
    // `displayPersonName` is idempotent + order-preserving (keeps "Last, First"),
    // so doing it here means `kualiData.employeeName` and every downstream
    // consumer carry the normalized name — not the raw caps. The identity-check
    // comparator (`classifyNameSimilarity`) is order/case-insensitive, so this
    // does not change its same/similar/different verdicts.
    result.employeeName = displayPersonName(result.employeeName);
    // Write extracted fields onto the tracker row BEFORE the step returns.
    // Anything that throws downstream (validateLastDayWorked, Kronos, Kuali
    // finalize, etc.) still leaves a populated detail grid instead of a row
    // of em-dashes. `rawTerminationType` is the un-mapped Kuali string —
    // edit-and-resume needs it for `mapReasonCode()` on the bypass path.
    ctx.updateData({
      name: result.employeeName,
      eid: result.eid,
      rawTerminationType: result.terminationType,
      separationDate: result.separationDate,
      lastDayWorked: result.lastDayWorked,
      terminationType: isVoluntaryTermination(result.terminationType) ? "Vol" : "Invol",
    });
    // Provenance: everything we just EXTRACTED from the Kuali separation doc.
    // Surfaces in the dashboard's "View Data" tab under this step.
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
