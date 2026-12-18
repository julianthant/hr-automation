import type { SeparationJob } from "@hr-automation/domain/separation-job";
import { log } from "@hr-automation/tracker/log";
import {
  findTerminationTransactionStatus,
  deletePendingTransaction,
} from "@hr-automation/systems/ucpath";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import type { DataPoint } from "@hr-automation/domain/data-point";

export type TransactionCheckResult =
  | { status: "none" }
  | { status: "approved" | "pending-reused"; transactionNumber: string }
  | { status: "pending-deleted"; transactionId: string }
  | { status: "pending-skipped-dryrun"; transactionId: string };

export async function runTransactionCheck(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  eid: string,
  opts: { dryRun: boolean; separationDate?: string; job?: SeparationJob; effectiveDate?: string; expectedComments?: string },
): Promise<TransactionCheckResult> {
  const t0 = Date.now();
  log.debug(`[Step: transaction-check] START eid='${eid}' dryRun=${opts.dryRun} sepDate='${opts.separationDate ?? ""}'`);
  try {
    log.step("=== Transaction Check (SS Smart HR) ===");
    const ucpathPage = await ctx.page("ucpath");
    const ter = await findTerminationTransactionStatus(ucpathPage, eid, {
      separationDate: opts.separationDate,
      job: opts.job,
      effectiveDate: opts.effectiveDate,
      expectedComments: opts.expectedComments,
    });

    try {
      await ctx.screenshot({ kind: "form", label: "transaction-check-ss-smart-hr", systems: ["ucpath"] });
    } catch (ignored) { void ignored; }

    const status = ter.found ? ter.approvalStatus.trim().toLowerCase() : "";

    {
      const searchPoints: DataPoint[] = [];
      if (ter.found) {
        searchPoints.push(
          { direction: "read", field: "transactionId", label: "Transaction ID", value: ter.transactionId, system: "UCPath SS Smart HR" },
          { direction: "read", field: "approvalStatus", label: "Approval Status", value: ter.approvalStatus, system: "UCPath SS Smart HR" },
        );
        if (ter.effectiveDate) {
          searchPoints.push({ direction: "read", field: "effectiveDate", label: "Effective Date", value: ter.effectiveDate, system: "UCPath SS Smart HR" });
        }
      } else if (ter.priorTerminationSkipped) {
        searchPoints.push({
          direction: "read",
          field: "existingTermination",
          label: "Existing Termination",
          value: "<none>",
          system: "UCPath SS Smart HR",
          note: `Prior TER outside separation window${ter.effectiveDate ? ` (effdt ${ter.effectiveDate})` : ""} — not reused`,
        });
      } else {
        searchPoints.push({
          direction: "read",
          field: "existingTermination",
          label: "Existing Termination",
          value: "<none>",
          system: "UCPath SS Smart HR",
        });
      }
      ctx.recordData(searchPoints);
    }

    if (ter.found && status === "approved") {
      log.warn(
        `[transaction-check] Existing termination #${ter.transactionId} is APPROVED — ` +
        `reusing it (skipping the UCPath transaction create) and filing a duplicate-termination note`,
      );
      ctx.recordData({
        direction: "read",
        field: "reusedTransactionNumber",
        label: "Reused Transaction #",
        value: ter.transactionId,
        system: "UCPath SS Smart HR",
        note: "Approved — UCPath transaction create will be skipped",
      });
      return { status: "approved", transactionNumber: ter.transactionId };
    }

    if (opts.job) {
      return ter.found && status === "pending"
        ? { status: "pending-reused", transactionNumber: ter.transactionId }
        : { status: "none" };
    }

    if (opts.dryRun) {
      log.warn(
        `[transaction-check] DRY RUN — would delete any pending termination for eid=${eid} from the ` +
        `in-progress grid, then create a fresh transaction (delete skipped in dry-run)`,
      );
      if (ter.found && status === "pending") {
        ctx.recordData({
          direction: "write",
          field: "pendingTermination",
          label: "Pending Termination",
          value: ter.transactionId,
          system: "UCPath In-Progress Grid",
          note: "Dry run — would delete before creating fresh transaction",
        });
      }
      return ter.found && status === "pending"
        ? { status: "pending-skipped-dryrun", transactionId: ter.transactionId }
        : { status: "none" };
    }

    const deletedCount = await deletePendingTransaction(ucpathPage, eid);
    if (deletedCount > 0) {
      log.warn(
        `[transaction-check] Deleted ${deletedCount} pending termination row(s) for eid=${eid} from the ` +
        `in-progress grid before creating a fresh transaction`,
      );
      ctx.recordData({
        direction: "write",
        field: "pendingTermination",
        label: "Pending Termination",
        value: deletedCount,
        system: "UCPath In-Progress Grid",
        note: `Deleted ${deletedCount} stale pending row(s) before fresh create`,
      });
      return { status: "pending-deleted", transactionId: ter.found ? ter.transactionId : "" };
    }
    log.step(
      `[transaction-check] No pending termination in the in-progress grid for eid=${eid} — ` +
      `proceeding to create`,
    );
    return { status: "none" };
  } finally {
    log.step(`[Step: transaction-check] END took=${Date.now() - t0}ms`);
  }
}
