import { expect, it } from "vitest";
import { getInputRunConfig } from "../../../../src/dashboard/lib/input-run-registry.js";
import { buildSctComment } from "../../../../src/systems/ucpath/salary-cost-transfer.js";

it("accepts a batch of SCT triples and preserves leading zeroes", () => {
  const config = getInputRunConfig("salary-cost-transfer");
  expect(config?.supportsDryRun).toBe(true);
  expect(config?.parseInput("10000000 09/13/2026 00012345, 10000001 10/01/2026 12345678")).toEqual({
    ok: true,
    inputs: [
      { emplId: "10000000", effectiveDate: "09/13/2026", positionNumber: "00012345" },
      { emplId: "10000001", effectiveDate: "10/01/2026", positionNumber: "12345678" },
    ],
  });
  expect(config?.parseInput("10000000 02/30/2026 00012345")).toMatchObject({ ok: false });
  expect(config?.parseInput("10000000 09/13/2026")).toMatchObject({ ok: false });
  expect(config?.parseInput("10000000 09/13/2026 00012345, 10000000 09/13/2026 00012345"))
    .toEqual({ ok: false, error: 'Duplicate Salary Cost Transfer input: "10000000 09/13/2026 00012345"' });
});

it("lists distinct pay-period end dates in chronological order", () => {
  expect(buildSctComment([
    ["11/07/2026", "09/26/2026"],
    ["10/10/2026", "10/10/2026"],
    ["10/24/2026"],
  ])).toEqual({
    dates: ["09/26/2026", "10/10/2026", "10/24/2026", "11/07/2026"],
    comment: "Retroactively charging Work Study for PPE 09/26/2026, 10/10/2026, 10/24/2026, 11/07/2026.",
  });
  expect(() => buildSctComment([[]])).toThrow("empty Pay Period End Date table");
  expect(() => buildSctComment([["09/26/2026", ""]])).toThrow("invalid Pay Period End Date");
  expect(() => buildSctComment([["02/30/2026"]])).toThrow("invalid Pay Period End Date");
});
