import { test } from "vitest";
import assert from "node:assert/strict";
import { z } from "zod";
import { buildPendingTrackerData } from "@hr-automation/runtime/pending-data";
import { defineWorkflow } from "@hr-automation/workflows/registration";

const childWorkflow = defineWorkflow({
  name: "trace-child-test",
  code: "pl",
  inputSubject: "eid",
  systems: [],
  steps: ["done"] as const,
  schema: z.object({ emplId: z.string() }),
  operatorSubject: (input) => ({ kind: "eid", label: input.emplId }),
  handler: async () => {},
});

const FIXED_AT = new Date("2026-05-30T14:30:12.000Z");

test("buildPendingTrackerData stamps a delegated child's trace id with the root code", () => {
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    parentRunId: "parent-run-1",
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: "abcd-1234-5678",
    rootCode: "os",
    at: FIXED_AT,
  });

  assert.match(data.__traceId, /^os-\d{6}-abcd$/);
});

test("buildPendingTrackerData falls back to the workflow's own code for a root row", () => {
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: "abcd-1234-5678",
    at: FIXED_AT,
  });

  assert.match(data.__traceId, /^pl-\d{6}-abcd$/);
});

test("buildPendingTrackerData omits the trace id entirely when no runId is supplied", () => {
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    rootCode: "os",
    at: FIXED_AT,
  });

  assert.equal(data.__traceId, undefined);
});

test("buildPendingTrackerData reuses a pre-frozen traceId verbatim instead of recomputing", () => {
  const frozen = "os-143012-abcd";
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: "abcd-1234-5678",
    rootCode: "os",
    at: new Date("2026-05-30T14:31:45.000Z"),
    traceId: frozen,
  });

  assert.equal(data.__traceId, frozen);
});

test("buildPendingTrackerData COMPOSES <rootTracePrefix>-<ownRunId4> for a delegated child (trace/span model)", () => {
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    parentRunId: "ocr-root-run",
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: "9d10-9999-0000",
    rootCode: "os",
    at: FIXED_AT,
    rootTracePrefix: "ou-090553",
  });

  assert.equal(data.__traceId, "ou-090553-9d10");
});

test("buildPendingTrackerData: a verbatim traceId (re-emit) wins over rootTracePrefix compose", () => {
  const frozen = "ou-090553-9d10";
  const data = buildPendingTrackerData({
    workflow: childWorkflow,
    input: { emplId: "10000050" },
    parentRunId: "ocr-root-run",
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: "ffff-1234-5678",
    rootCode: "os",
    at: FIXED_AT,
    rootTracePrefix: "ou-090553",
    traceId: frozen,
  });

  assert.equal(data.__traceId, frozen);
});
