import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PATHS } from "@hr-automation/services/config";
import { defineWorkflow } from "../../registration.js";
import { todayMmDdYyyy } from "@hr-automation/domain/dates";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import { loginToUCPath } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import {
  enterSalaryCostTransfer,
  openSalaryCostTransfer,
  saveSalaryCostTransfer,
  searchSalaryCostTransfer,
  submitSalaryCostTransfer,
} from "@hr-automation/systems/ucpath/salary-cost-transfer";
import { runtimeDir, runtimeFilePath } from "@hr-automation/tracker/paths";
import { SalaryCostTransferInputSchema, salaryCostTransferItemId, toIsoDate } from "@hr-automation/contracts/inputs/salary-cost-transfer";

export const salaryCostTransferWorkflow = defineWorkflow({
  name: "salary-cost-transfer",
  label: "Salary Cost Transfer",
  archetype: "single",
  inputSubject: "eid",
  code: "sc",
  category: "Work Study",
  iconName: "Briefcase",
  systems: [{ id: "ucpath", login: requireLogin(loginToUCPath, "UCPath authentication failed") }],
  steps: ["search-payroll", "save-draft", "validate-transfer", "submit-transfer"] as const,
  schema: SalaryCostTransferInputSchema,
  runtimePolicy: DEFAULT_WORKFLOW_RUNTIME_POLICY,
  deriveItemId: salaryCostTransferItemId,
  operatorSubject: ({ emplId }) => buildOperatorSubject({ kind: "eid", value: emplId }),
  initialData: ({ emplId, effectiveDate, positionNumber }) => ({
    emplId, effectiveDate, positionNumber, draftId: "", transactionId: "", payPeriodEndDates: "",
  }),
  getId: ({ emplId }) => emplId,
  detailFields: [
    { key: "emplId", label: "Empl ID" },
    { key: "positionNumber", label: "Position Number" },
    { key: "emplRecord", label: "Empl Record" },
    { key: "effectiveDate", label: "Effective Date" },
    { key: "thruDate", label: "Thru Date" },
    { key: "selectedRows", label: "Selected Payroll Rows" },
    { key: "payPeriodEndDates", label: "Pay Period End Dates" },
    { key: "draftId", label: "Draft SCT ID" },
    { key: "transactionId", label: "Submitted SCT ID" },
    { key: "status", label: "Status" },
  ],
  handler: async (ctx, input) => {
    const thruDate = todayMmDdYyyy();
    const { emplId, effectiveDate, positionNumber } = input;
    if (toIsoDate(effectiveDate) > toIsoDate(thruDate)) {
      throw new Error(`UCPath SCT employee ${emplId}: effective date ${effectiveDate} is after ${thruDate}`);
    }
    const trackerDir = ctx.trackerDir ?? PATHS.trackerDir;
    const itemId = salaryCostTransferItemId(input);
    const writeRecord = runtimeFilePath(`salary-cost-transfer-${itemId}.txt`, trackerDir);

    await ctx.step("search-payroll", async () => {
      const page = await ctx.page("ucpath");
      await openSalaryCostTransfer(page);
      const selection = await searchSalaryCostTransfer(page, {
        emplId, positionNumber, fromDate: effectiveDate, thruDate,
      });
      ctx.updateData({ ...selection, thruDate });
    });

    if (input.dryRun) {
      ctx.skipStep("save-draft");
      ctx.skipStep("validate-transfer");
      ctx.skipStep("submit-transfer");
      ctx.updateData({ dryRun: true, status: "Dry Run Complete" });
      return;
    }

    const draftId = await ctx.step("save-draft", async () => {
      const page = await ctx.page("ucpath");
      ctx.signal.throwIfAborted();
      mkdirSync(runtimeDir(trackerDir), { recursive: true });
      // Save creates a UCPath draft, so reserve before the first write.
      try {
        writeFileSync(writeRecord, `${ctx.runId}\n`, { flag: "wx", mode: 0o600, flush: true });
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
        const previous = readFileSync(writeRecord, "utf8").match(/^SCT\d+$/m)?.[0];
        throw new Error(`UCPath SCT ${itemId}: an earlier attempt reached Save. Review ${previous ?? "the earlier attempt"} in UCPath before retrying.`, { cause });
      }
      const id = await saveSalaryCostTransfer(page);
      ctx.updateData({ draftId: id, status: "Draft Saved" });
      appendFileSync(writeRecord, `${id}\n`, { flush: true });
      return id;
    });

    await ctx.step("validate-transfer", async () => {
      const dates = await enterSalaryCostTransfer(await ctx.page("ucpath"), draftId);
      ctx.updateData({ payPeriodEndDates: dates.join(", "), status: "Validated" });
    });

    await ctx.step("submit-transfer", async () => {
      const id = await submitSalaryCostTransfer(await ctx.page("ucpath"), draftId);
      ctx.updateData({ transactionId: id, status: "Pending Approval" });
    });
  },
});
