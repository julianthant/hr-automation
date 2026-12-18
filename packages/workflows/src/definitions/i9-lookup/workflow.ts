import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { loginToI9 } from "@hr-automation/systems/i9/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import { lookupSection2Signer } from "@hr-automation/systems/i9/signer";
import { I9LookupInputSchema, type I9LookupInput } from "./schema.js";

const I9_LOOKUP_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  memberRow: {
    titleSource: "person",
  },
  delegation: {
    ...DEFAULT_WORKFLOW_RUNTIME_POLICY.delegation,
    alwaysOperationDelegatedMembers: true,
  },
};

const i9LookupSteps = ["lookup"] as const;

type I9LookupCtx = Pick<
  Ctx<typeof i9LookupSteps, I9LookupInput>,
  "page" | "screenshot" | "step" | "updateData"
>;

export async function handleI9Lookup(
  ctx: I9LookupCtx,
  input: I9LookupInput,
  lookupImpl: typeof lookupSection2Signer = lookupSection2Signer,
): Promise<void> {
  const page = await ctx.page("i9");
  await ctx.step("lookup", async () => {
    const result = await lookupImpl(page, {
      lastName: input.lastName,
      firstName: input.firstName,
      ...(input.ssn ? { ssn: input.ssn } : {}),
    });
    ctx.updateData({
      signerName: result.signerName ?? "",
      i9Status: result.status,
      ...(result.profileId ? { profileId: result.profileId } : {}),
    });
    await ctx.screenshot({ kind: "form", label: "i9-lookup-summary", systems: ["i9"] });
  });
}

export const i9LookupWorkflow = defineWorkflow({
  name: "i9-lookup",
  label: "I9 Lookup",
  archetype: "single",
  inputSubject: "name",
  code: "i9",
  category: "Search",
  iconName: "ShieldCheck",
  systems: [
    {
      id: "i9",
      login: requireLogin(loginToI9, "I9 authentication failed"),
    },
  ],
  steps: i9LookupSteps,
  schema: I9LookupInputSchema,
  runtimePolicy: I9_LOOKUP_WORKFLOW_RUNTIME_POLICY,
  detailFields: [
    { key: "signerName", label: "Authorized Official Signer" },
    { key: "i9Status", label: "I-9 Status" },
  ],
  operatorSubject: (input) =>
    buildOperatorSubject({
      kind: "person",
      value: `${input.lastName}, ${input.firstName}`,
    }),
  handler: handleI9Lookup,
});

export async function runI9LookupWorkflow(input: I9LookupInput): Promise<void> {
  await runWorkflow(i9LookupWorkflow, input);
}
