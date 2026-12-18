import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { searchPerson } from "@hr-automation/systems/ucpath/navigate";
import type { PersonLookupMatchInput } from "@hr-automation/contracts/inputs/person-lookup";

type PersonLookupMatchCtx = Pick<
  Ctx<readonly ["searching"], PersonLookupMatchInput>,
  "page" | "screenshot" | "updateData"
>;

export async function handlePersonMatch(
  ctx: PersonLookupMatchCtx,
  input: PersonLookupMatchInput,
  searchImpl: typeof searchPerson = searchPerson,
): Promise<void> {
  const page = await ctx.page("ucpath");
  const ssn = typeof input.ssn === "string" ? input.ssn : "";
  const dob = typeof input.dob === "string" ? input.dob : "";
  const result = await searchImpl(
    page,
    ssn,
    input.firstName,
    input.lastName,
    dob,
  );
  const match = result.matches?.[0];
  ctx.updateData({
    found: result.found ? "true" : "false",
    matchedEmplId: match?.emplId ?? "",
    matchedName: match
      ? [match.firstName, match.lastName].filter(Boolean).join(" ")
      : "",
  });
  await ctx.screenshot({
    kind: "form",
    label: "person-lookup-match-result",
    systems: ["ucpath"],
  });
}
