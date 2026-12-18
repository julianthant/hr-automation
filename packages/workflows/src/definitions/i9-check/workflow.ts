import { defineWorkflow } from "../../registration.js";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { i9CheckStatusExtensions } from "@hr-automation/domain/i9-check-status";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import { loginToUCPath } from "@hr-automation/systems/auth/login";
import { UCPATH_SMART_HR_URL } from "@hr-automation/services/config";
import { I9CheckMemberInputSchema, type I9CheckMemberInput } from "./schema.js";
import { runI9CheckMember } from "./check.js";

const i9CheckSteps = ["person-match", "person-lookup", "roster-match"] as const;

export const i9CheckWorkflow = defineWorkflow({
  name: "i9-check",
  label: "I-9 Check",
  archetype: "single",
  inputSubject: "name",
  code: "ic",
  category: "Separations",
  iconName: "FileSearch",
  statusExtensions: i9CheckStatusExtensions,
  systems: [
    {
      id: "ucpath",
      login: requireLogin(loginToUCPath, "UCPath authentication failed"),
      resetUrl: UCPATH_SMART_HR_URL,
    },
  ],
  authSteps: true,
  steps: i9CheckSteps,
  schema: I9CheckMemberInputSchema,
  runtimePolicy: DEFAULT_WORKFLOW_RUNTIME_POLICY,
  batch: {
    mode: "sequential",
    betweenItems: ["reset"],
  },
  detailFields: [
    { key: "name",              label: "Employee" },
    { key: "eid",               label: "EID",                  inputKind: "id" },
    { key: "ppsEid",            label: "PPS ID",               inputKind: "id" },
    { key: "i9HireDate",        label: "Hire Date (from I-9)", inputKind: "date" },
    { key: "separationDate",    label: "Separation Date",      inputKind: "date" },
    { key: "ucpathFoundLabel",  label: "Found in UCPath?" },
    { key: "section1Present",   label: "Section 1 present" },
    { key: "section2Present",   label: "Section 2 present" },
  ],
  getName: (d) => d.name ?? "",
  getId: (d) => d.eid ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "person", value: input.person.name }),
  handler: async (ctx: Ctx<typeof i9CheckSteps, I9CheckMemberInput>, input) => {
    await runI9CheckMember(ctx, input);
  },
});
