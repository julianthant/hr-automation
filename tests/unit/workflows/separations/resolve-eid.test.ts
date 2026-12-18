import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { resolveSeparationEid } from "@hr-automation/workflows/separations/workflow";
import type { KualiSeparationData } from "@hr-automation/systems/kuali";
import { personLookupWorkflow } from "@hr-automation/workflows/person-lookup";

function makeKualiData(overrides: Partial<KualiSeparationData> = {}): KualiSeparationData {
  return {
    employeeName: privateValue("name:e675750f859d1b38"),
    eid: "1061029",
    lastDayWorked: "03/20/2026",
    separationDate: "03/21/2026",
    terminationType: "Resign - Personal Reasons",
    location: "",
    ...overrides,
  };
}

function makeStubCtx(delegateResult: {
  status: "done" | "failed" | "cancelled" | "pending";
  data?: Record<string, string>;
  error?: { message: string };
}) {
  const calls: Array<{ workflow: string; input: unknown }> = [];
  const ctx = {
    delegateTo: async (child: { config: { name: string } }, input: unknown) => {
      calls.push({ workflow: child.config.name, input });
      return {
        workflow: child.config.name,
        runId: "stub-run",
        itemId: "stub-item",
        ...delegateResult,
      };
    },
  } as unknown as Parameters<typeof resolveSeparationEid>[0];
  return { ctx, calls };
}

describe("resolveSeparationEid (conditional)", () => {
  it("(1) FOUND + name mismatch + different resolved EID → needs-approval (no silent override)", async () => {
    const { ctx, calls } = makeStubCtx({
      status: "done",
      data: {
        emplId: "10772489",
        name: "Jason Perez",
        department: "FACILITIES MANAGEMENT",
        payrollTitle: "BLDG MAINT WORKER SR",
      },
    });
    const kualiData = makeKualiData({ eid: privateValue("id:5f40ed01d583a15c"), employeeName: "Perez, Jason" });

    const result = await resolveSeparationEid(ctx, kualiData, {
      found: true,
      name: "Some Other Person",
    });

    assert.equal(result.status, "needs-approval", "a DIFFERENT EID pauses for approval");
    assert.equal(result.status === "needs-approval" && result.proposedEid, "10772489");
    assert.equal(result.status === "needs-approval" && result.proposedName, "Jason Perez");
    assert.equal(result.status === "needs-approval" && result.proposedDepartment, "FACILITIES MANAGEMENT");
    assert.equal(result.status === "needs-approval" && result.proposedPayrollTitle, "BLDG MAINT WORKER SR");
    assert.equal(calls.length, 1, "exactly one delegation");
    assert.equal(calls[0].workflow, personLookupWorkflow.config.name);
    assert.deepEqual(calls[0].input, { name: "Perez, Jason" }, "delegated BY NAME");
  });

  it("(2) FOUND + name mismatch but resolved EID matches Kuali → verified", async () => {
    const { ctx, calls } = makeStubCtx({ status: "done", data: { emplId: "10772489" } });
    const kualiData = makeKualiData({ eid: "10772489", employeeName: privateValue("name:e675750f859d1b38") });

    const result = await resolveSeparationEid(ctx, kualiData, { found: true, name: "M. Mendoza" });

    assert.equal(result.status, "verified", "matching EID is verified, not paused");
    assert.equal(result.status === "verified" && result.eid, "10772489");
    assert.equal(calls.length, 1, "still delegated to confirm");
  });

  it("(3) NOT found + short EID → needs-approval with the resolved 8-digit EID", async () => {
    const { ctx, calls } = makeStubCtx({ status: "done", data: { emplId: "10610290" } });
    const kualiData = makeKualiData({ eid: "1061029", employeeName: privateValue("name:e675750f859d1b38") });

    const result = await resolveSeparationEid(ctx, kualiData, { found: false, name: "" });

    assert.equal(result.status, "needs-approval", "a new EID resolved by name pauses for approval");
    assert.equal(result.status === "needs-approval" && result.proposedEid, "10610290");
    assert.deepEqual(calls[0].input, { name: privateValue("name:e675750f859d1b38") }, "delegated BY NAME (no bad EID passed)");
  });

  it("(4) NOT found + a COMPLETE 8-digit EID → fails loud with NO delegation", async () => {
    const { ctx, calls } = makeStubCtx({ status: "done", data: { emplId: "10999999" } });
    const kualiData = makeKualiData({ eid: "10772489", employeeName: privateValue("name:e675750f859d1b38") });

    await assert.rejects(
      () => resolveSeparationEid(ctx, kualiData, { found: false, name: "" }),
      (err: Error) => {
        assert.match(err.message, new RegExp("found no record for \"" + privateValue("name:e675750f859d1b38") + "\""));
        assert.match(err.message, /complete 8 digits/);
        assert.match(err.message, /Fix the EID\/name in the Kuali form and retry\./);
        return true;
      },
    );
    assert.equal(calls.length, 0, "a complete-but-missing EID is never looked up by name");
  });

  it("(5) fails loud when person-lookup returns a FAILED run", async () => {
    const { ctx } = makeStubCtx({ status: "failed", error: { message: "no match in UCPath" } });
    const kualiData = makeKualiData({ eid: "1061029", employeeName: privateValue("name:e675750f859d1b38") });

    await assert.rejects(
      () => resolveSeparationEid(ctx, kualiData, { found: false, name: "" }),
      (err: Error) => {
        assert.match(err.message, new RegExp("Could not verify the EID for \"" + privateValue("name:e675750f859d1b38") + "\""));
        assert.match(err.message, /person-lookup resolved no UCPath EID by name/);
        return true;
      },
    );
  });

  it("(5) fails loud when person-lookup is DONE but resolves an invalid emplId", async () => {
    const { ctx } = makeStubCtx({ status: "done", data: { emplId: "1061029" } });
    const kualiData = makeKualiData({ eid: "1061029" });

    await assert.rejects(
      () => resolveSeparationEid(ctx, kualiData, { found: false, name: "" }),
      /person-lookup resolved no UCPath EID by name/,
    );
  });

  it("(5) fails loud when person-lookup returns done with no data at all", async () => {
    const { ctx } = makeStubCtx({ status: "done" });
    const kualiData = makeKualiData({ eid: "1061029" });

    await assert.rejects(
      () => resolveSeparationEid(ctx, kualiData, { found: false, name: "" }),
      /Fix the name\/EID in the Kuali form and retry\./,
    );
  });
});
