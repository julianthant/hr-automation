import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import {
  fillTransactionResults,
  fillTimekeeperComments,
  verifyTxnNumberFilled,
  saveAndVerifySeparation,
} from "@hr-automation/systems/kuali";
import { finalTransactions } from "@hr-automation/systems/kuali/selectors";
import { buildDateChangeComments, buildSeparationDateChangeComment, getInitials, joinComments } from "../schema.js";
import type { KualiSeparationData } from "@hr-automation/systems/kuali";
import type { Ctx } from "@hr-automation/runtime/kernel/types";

export interface KualiFinalizationArgs {
  kualiPage: Page;
  kualiData: KualiSeparationData;
  lastDayWorked: string;
  separationDate: string;
  ldwChanged: boolean;
  separationDateChanged: boolean;
  transactionNumber: string;
  finalTermEffDate: string;
  timekeeperName: string;
}

export async function runKualiFinalize(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  args: KualiFinalizationArgs,
): Promise<void> {
  const { kualiPage, kualiData, lastDayWorked, separationDate, ldwChanged, separationDateChanged, transactionNumber, finalTermEffDate, timekeeperName } = args;
  const t0 = Date.now();
  log.debug(`[Step: kuali-finalization] START txnNumber='${transactionNumber || "<empty>"}'`);
  log.step("=== PHASE 3: Kuali finalization ===");

  log.step(`[Kuali] Filling Termination Effective Date: ${finalTermEffDate}`);
  await finalTransactions.terminationEffDate(kualiPage).fill(finalTermEffDate, { timeout: 5_000 });

  await fillTransactionResults(kualiPage, transactionNumber);
  if (!transactionNumber) {
    log.error("[Kuali] No transaction number — left blank for manual entry");
  }

  const initials = getInitials(timekeeperName);
  const dateChangeComments = joinComments(
    ldwChanged ? buildDateChangeComments(kualiData.lastDayWorked, lastDayWorked, initials) : "",
    separationDateChanged
      ? buildSeparationDateChangeComment(kualiData.separationDate, separationDate, initials)
      : "",
  );
  const newComments = joinComments(dateChangeComments, (ctx.data.comments as string | undefined) ?? "");
  if (newComments) {
    log.step(`[Kuali] Comments to add: ${newComments}`);
    await fillTimekeeperComments(kualiPage, newComments);
  }

  await verifyTxnNumberFilled(kualiPage, transactionNumber);

  await ctx.screenshot({ kind: 'form', label: 'kuali-finalization-saved', systems: ['kuali'] });

  await saveAndVerifySeparation(kualiPage, transactionNumber, finalTermEffDate);
  log.step(`[Step: kuali-finalization] END took=${Date.now() - t0}ms success`);
}
