import type { SeparationJob } from "@hr-automation/domain/separation-job";
import { selectTerminationEmploymentRecord, verifyTerminationJob } from "@hr-automation/systems/ucpath/termination-job";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { WorkflowError } from "@hr-automation/domain/workflow-error";
import {
  navigateToSmartHR,
  getContentFrame,
  clickSmartHRTransactions,
  selectTemplate,
  enterEffectiveDate,
  clickCreateTransaction,
  selectReasonCode,
  fillComments,
  fillTerminationLastDateWorked,
  clickSaveAndSubmit,
  findExistingTerminationTransaction,
  findTerminationTransactionStatus,
  scrollToTransactionReadbackArea,
} from "@hr-automation/systems/ucpath";
import { ssSmartHRTransactions } from "@hr-automation/systems/ucpath/selectors";
import type { KualiSeparationData } from "@hr-automation/systems/kuali";
import type { Ctx } from "@hr-automation/runtime/kernel/types";

export interface UcpathTransactionResult {
  transactionNumber: string;
  submittedWithoutTxnNumber: boolean;
}

export function decideUcpathTransactionSmartHrNav(state: {
  alreadyAtSmartHR: boolean;
  ranSsSmartHrLookup: boolean;
}): "navigate" | "skip" {
  if (state.ranSsSmartHrLookup) return "navigate";
  return state.alreadyAtSmartHR ? "skip" : "navigate";
}

export class EmplIdNotRecognizedError extends WorkflowError {
  constructor(emplId: string, employeeName: string) {
    super(
      `UCPath did not recognize Empl ID "${emplId}" for "${employeeName}" — the Smart HR ` +
      `transaction never advanced past "Enter Transaction Details" (the Empl ID field is in an ` +
      `error state / no Employment Record was found). The EID was name-verified upstream, so ` +
      `confirm the employee has an active employment record eligible for termination, then retry.`,
    );
    this.name = "EmplIdNotRecognizedError";
  }
}

export class LastDateWorkedVerificationError extends WorkflowError {
  constructor(expectedDate: string, detail: string) {
    super(
      `UCPath could not verify Last Date Worked "${expectedDate}" with the override checked — ` +
      `${detail}. The transaction was not submitted; review the Smart HR form before retrying.`,
    );
    this.name = "LastDateWorkedVerificationError";
  }
}

export async function runUcpathTransaction(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  kualiData: KualiSeparationData,
  finalTermEffDate: string,
  ucpathReason: string,
  finalComments: string,
  template: string,
  initialTransactionNumber: string,
  lastDayWorked: string,
  job?: SeparationJob,
): Promise<UcpathTransactionResult> {
  const t0 = Date.now();
  log.debug(`[Step: ucpath-transaction] START empl='${kualiData.eid}' template='${template}'`);
  let transactionNumber = initialTransactionNumber;
  let submittedWithoutTxnNumber = false;
  try {
    log.step("=== UCPath Smart HR Transaction ===");
    const ucpathPage = await ctx.page("ucpath");

    const lookupResult = await findExistingTerminationTransaction(
      ucpathPage,
      kualiData.eid,
      finalTermEffDate,
      job,
      finalComments,
    );
    if (lookupResult.txnNumber) {
      log.warn(`[UCPath Txn] Existing termination transaction #${lookupResult.txnNumber} found on Smart HR list — skipping submit.`);
      transactionNumber = lookupResult.txnNumber;
      ctx.updateData({ transactionNumber });
      await ctx.screenshot({ kind: 'form', label: 'ucpath-transaction-existing', systems: ['ucpath'], stitch: true });
      return { transactionNumber, submittedWithoutTxnNumber };
    }

    let ranSsSmartHrLookup = false;
    if (job) {
      const ssExisting = await findTerminationTransactionStatus(ucpathPage, kualiData.eid, {
        job,
        effectiveDate: finalTermEffDate,
        expectedComments: finalComments,
      });
      ranSsSmartHrLookup = true;
      if (ssExisting.found && ssExisting.transactionId) {
        log.warn(`[UCPath Txn] Existing termination transaction #${ssExisting.transactionId} found on SS Smart HR — skipping submit.`);
        transactionNumber = ssExisting.transactionId;
        ctx.updateData({ transactionNumber });
        await ctx.screenshot({ kind: 'form', label: 'ucpath-transaction-existing-ss', systems: ['ucpath'], stitch: true });
        return { transactionNumber, submittedWithoutTxnNumber };
      }
    }

    try {
      const smartHrNav = decideUcpathTransactionSmartHrNav({
        alreadyAtSmartHR: lookupResult.alreadyAtSmartHR,
        ranSsSmartHrLookup,
      });
      if (smartHrNav === "navigate") {
        await navigateToSmartHR(ucpathPage);
        await clickSmartHRTransactions(ucpathPage);
      } else {
        log.step("[UCPath Txn] Already at Smart HR Transactions — skipping re-navigation");
      }

      const frame = getContentFrame(ucpathPage);
      await selectTemplate(frame, template);
      await enterEffectiveDate(frame, finalTermEffDate);

      const createResult = await clickCreateTransaction(ucpathPage, frame);
      if (!createResult.success) {
        log.error(`[UCPath Txn] Create failed: ${createResult.error}`);
        return { transactionNumber, submittedWithoutTxnNumber };
      }
      log.step("[UCPath Txn] Filling Empl ID...");
      await ssSmartHRTransactions.emplIdInput(frame).fill(kualiData.eid, { timeout: 10_000 });
      if (job) await selectTerminationEmploymentRecord(ucpathPage, job);
      await selectReasonCode(ucpathPage, frame, ucpathReason);

      try {
        await fillComments(ucpathPage, frame, finalComments);
      } catch (e) {
        const stillOnDetails = await ssSmartHRTransactions
          .emplIdInput(frame)
          .isVisible({ timeout: 2_000 })
          .catch(() => false);
        if (stillOnDetails) {
          await ctx.screenshot({ kind: "error", label: "ucpath-emplid-not-recognized", systems: ['ucpath'], stitch: true });
          throw new EmplIdNotRecognizedError(kualiData.eid, kualiData.employeeName);
        }
        throw e;
      }

      try {
        await fillTerminationLastDateWorked(ucpathPage, frame, lastDayWorked);
      } catch (e) {
        await ctx.screenshot({
          kind: "error",
          label: "ucpath-last-date-worked-unverified",
          systems: ["ucpath"],
          stitch: true,
        });
        throw new LastDateWorkedVerificationError(lastDayWorked, errorMessage(e));
      }
      ctx.recordData({
        direction: "write",
        field: "lastDayWorked",
        label: "Last Date Worked",
        value: lastDayWorked,
        system: "UCPath Smart HR",
      });

      if (job) {
        await verifyTerminationJob(frame, kualiData.eid, job, finalTermEffDate);
        await fillComments(ucpathPage, frame, finalComments);
      }
      const submitResult = await clickSaveAndSubmit(ucpathPage, frame, kualiData.eid, job ? {
        terminationJob: job, terminationEffectiveDate: finalTermEffDate, terminationComments: finalComments,
      } : {});
      transactionNumber = submitResult.transactionNumber ?? "";
      log.step(
        `[UCPath Txn] submit result: success=${submitResult.success} `
        + `txnNumber='${transactionNumber || "<empty>"}' `
        + `reasonMessage='${submitResult.error ?? "<none>"}'`,
      );
      if (!submitResult.success) {
        log.error(`[UCPath Txn] Submit failed: ${submitResult.error}`);
        return { transactionNumber, submittedWithoutTxnNumber };
      }
      if (!transactionNumber && job) {
        log.step(`[UCPath Txn] Submit returned no transaction number — attempting recovery via SS Smart HR for ${kualiData.eid}/${job.emplRecord}...`);
        try {
          const recovered = await findTerminationTransactionStatus(ucpathPage, kualiData.eid, {
            job,
            effectiveDate: finalTermEffDate,
            expectedComments: finalComments,
          });
          if (recovered.found && recovered.transactionId) {
            transactionNumber = recovered.transactionId;
            log.success(`[UCPath Txn] Successfully recovered receipt #${transactionNumber} via SS Smart HR`);
          }
        } catch (e) {
          log.warn(`[UCPath Txn] SS Smart HR receipt recovery failed: ${errorMessage(e)}`);
        }
      }
      if (!transactionNumber) {
        submittedWithoutTxnNumber = true;
        await scrollToTransactionReadbackArea(getContentFrame(ucpathPage));
        await ctx.screenshot({ kind: 'error', label: 'ucpath-transaction-submitted-missing-number', systems: ['ucpath'], stitch: true });
        return { transactionNumber, submittedWithoutTxnNumber };
      }
      ctx.updateData({ transactionNumber });
      log.success(`[UCPath Txn] Transaction submitted (#${transactionNumber})`);
      await ctx.screenshot({ kind: 'form', label: 'ucpath-transaction-submitted', systems: ['ucpath'], stitch: true });
    } catch (e) {
      if (job) throw e;
      if (e instanceof EmplIdNotRecognizedError || e instanceof LastDateWorkedVerificationError) throw e;
      log.error(`[UCPath Txn] Failed: ${errorMessage(e)}`);
      await ctx.screenshot({ kind: "error", label: "ucpath-transaction-failed", systems: ['ucpath'], stitch: true });
    }

    if (ctx.isBatch) {
      try {
        await navigateToSmartHR(ucpathPage);
      } catch (ignored) { void ignored; }
    }
  } finally {
    log.step(
      `[Step: ucpath-transaction] END took=${Date.now() - t0}ms `
      + `txnNumber='${transactionNumber || "<empty>"}'`,
    );
  }
  return { transactionNumber, submittedWithoutTxnNumber };
}
