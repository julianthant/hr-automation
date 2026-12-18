import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { loginToNewKronos } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import { debugScreenshot } from "@hr-automation/browser/screenshot";
import { lookupEmployee } from "./csv-lookup.js";
import {
  determinePayRuleAction,
  payRuleElectionCode,
} from "./election-logic.js";
import { KronosPayRuleInputSchema, type KronosPayRuleInput } from "@hr-automation/contracts/inputs/kronos-pay-rule";
import {
  searchEmployee,
  selectEmployeeResult,
} from "@hr-automation/systems/new-kronos";
import {
  clickGoToPeople,
  verifyPeopleEmployee,
  resetNewKronosToHome,
  expandTimekeeperSection,
  addPayRule,
  savePersonRecord,
} from "@hr-automation/systems/new-kronos/navigate";

const kronosPayRuleSteps = ["csv-lookup", "determine-action", "kronos-auth", "update-pay-rule"] as const;

const PAY_RULE_EFFECTIVE_DATE = "07/01/2026";

export const kronosPayRuleWorkflow = defineWorkflow({
  name: "kronos-pay-rule",
  label: "Kronos Paycodes",
  archetype: "single",
  inputSubject: "eid",
  code: "kp",
  category: "Payroll",
  iconName: "Clock",
  systems: [
    {
      id: "new-kronos",
      login: requireLogin(loginToNewKronos, "New Kronos authentication failed"),
    },
  ],
  authSteps: false,
  steps: kronosPayRuleSteps,
  schema: KronosPayRuleInputSchema,
  runtimePolicy: DEFAULT_WORKFLOW_RUNTIME_POLICY,
  detailFields: [
    { key: "name", label: "Employee" },
    { key: "emplId", label: "Empl ID" },
    { key: "unionCode", label: "Union Code" },
    { key: "currentPayRule", label: "Current Pay Rule" },
    { key: "newPayRule", label: "New Pay Rule" },
    { key: "oldCode", label: "Old Code" },
    { key: "newCode", label: "New Code" },
  ],
  getName: (d) => d.name ?? "",
  getId: (d) => d.emplId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "eid", value: input.emplId }),
  handler: async (ctx, input) => {
    ctx.updateData({ emplId: input.emplId });

    const action = await ctx.step("csv-lookup", async () => {
      const employee = lookupEmployee(input.emplId);
      if (!employee) {
        throw new Error(`Employee ${input.emplId} not found in OT Elections Tracker CSV`);
      }
      ctx.updateData({
        name: employee.employeeName,
        unionCode: employee.unionCode,
        currentPayRule: employee.payRuleInUKG,
        oldCode: payRuleElectionCode(employee.payRuleInUKG) ?? "—",
        newCode: "—",
      });
      log.step(
        `[Kronos Pay Rule] Found ${employee.employeeName} (${employee.employeeId}) — ` +
        `Union: ${employee.unionCode}, Pay Rule: ${employee.payRuleInUKG}, ` +
        `Current Election: ${employee.currentElection}, ` +
        `New Election: ${employee.newElection || "(blank)"}`,
      );

      return determinePayRuleAction(employee);
    });

    await ctx.step("determine-action", async () => {
      if (action.action === "skip") {
        ctx.updateData({
          status: `Skipped: ${action.reason}`,
          newPayRule: "—",
          newCode: "—",
        });
        log.step(`[Kronos Pay Rule] Skipping: ${action.reason}`);
        return;
      }
      const change = action;
      ctx.updateData({
        newPayRule: change.newPayRule,
        oldCode: change.oldCode,
        newCode: change.newCode,
      });
      log.step(
        `[Kronos Pay Rule] Action: ${change.currentPayRule} → ${change.newPayRule} (${change.reason})`,
      );
    });

    if (action.action === "skip") return;
    const changeAction = action;

    ctx.markStep("kronos-auth");
    await ctx.page("new-kronos");

    await ctx.step("update-pay-rule", async () => {
      const page = await ctx.page("new-kronos");

      await resetNewKronosToHome(page);

      const found = await searchEmployee(page, input.emplId);
      if (!found) {
        throw new Error(`Employee ${input.emplId} not found in Kronos`);
      }

      const selected = await selectEmployeeResult(page);
      if (!selected) {
        throw new Error(
          `[Kronos Pay Rule] Could not select employee ${input.emplId} in search results`,
        );
      }
      const openedPeople = await clickGoToPeople(page, input.emplId);
      if (!openedPeople) {
        throw new Error(
          `[Kronos Pay Rule] Could not open People page for employee ${input.emplId}`,
        );
      }

      const idCheck = await verifyPeopleEmployee(page, input.emplId);
      if (!idCheck.ok) {
        throw new Error(
          `[Kronos Pay Rule] People editor is showing ${idCheck.shownEid ?? "an unknown employee"}, ` +
          `not ${input.emplId} — aborting before add/save to avoid editing the wrong person`,
        );
      }

      await expandTimekeeperSection(page);
      await addPayRule(page, changeAction.newPayRule, PAY_RULE_EFFECTIVE_DATE);

      await debugScreenshot(page, "kronos-pay-rule-before-save");

      await savePersonRecord(page);

      await debugScreenshot(page, "kronos-pay-rule-after-save");

      ctx.updateData({ status: "Updated" });
      log.success(
        `[Kronos Pay Rule] Updated ${input.emplId}: ` +
        `${changeAction.currentPayRule} → ${changeAction.newPayRule}`,
      );
    });
  },
});

export async function runKronosPayRule(input: KronosPayRuleInput): Promise<void> {
  try {
    await runWorkflow(kronosPayRuleWorkflow, input);
    log.success("Kronos pay rule update completed successfully");
  } catch (err) {
    log.error(`Kronos pay rule update failed: ${errorMessage(err)}`);
    throw err;
  }
}
