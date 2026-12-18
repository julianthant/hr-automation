import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import { z } from "zod";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";

import {
  createDelegationRuntime,
  makeGatedWorkflow,
  createGateCoordinator,
  readQueueStateIncludingTerminals,
  rawVerifyRecordFromStub,
  type StubVerifyOcrRecord,
} from "./_runtime/index.js";
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import { PERSON_LOOKUP_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/workflows/person-lookup/workflow";
import type { RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";

const REAL_TRACKER_DIR = ".tracker";
const FIXTURE_PDF = "data/documents/detect-test.pdf";

function snapshotRealTracker(): string[] | null {
  if (!existsSync(REAL_TRACKER_DIR)) return null;
  return readdirSync(REAL_TRACKER_DIR).sort();
}

async function waitForQueue(
  workflow: string,
  dir: string,
  pred: (st: Awaited<ReturnType<typeof readQueueStateIncludingTerminals>>) => boolean,
  timeoutMs = 30_000,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    const st = await readQueueStateIncludingTerminals(workflow, dir);
    if (pred(st)) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error(`waitForQueue(${workflow}) timed out: ${JSON.stringify(st)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

const PlInputSchema = z.object({ name: z.string().min(1) }).passthrough();
const I9InputSchema = z.object({ lastName: z.string().min(1), firstName: z.string().min(1) }).passthrough();

const I9_RUNTIME_POLICY = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  memberRow: { titleSource: "person" as const },
  delegation: { ...DEFAULT_WORKFLOW_RUNTIME_POLICY.delegation, alwaysOperationDelegatedMembers: true },
};

function makePlStub(): RegisteredWorkflow<z.infer<typeof PlInputSchema>, readonly string[]> {
  return defineWorkflow({
    name: "person-lookup",
    label: "Person Lookup",
    code: "pl",
    archetype: "single",
    inputSubject: "name",
    systems: [],
    authSteps: false,
    steps: ["searching"] as const,
    schema: PlInputSchema,
    runtimePolicy: PERSON_LOOKUP_WORKFLOW_RUNTIME_POLICY,
    initialData: (input) => ({ searchName: typeof input.name === "string" ? input.name : "" }),
    getId: (d) => d.searchName ?? "",
    getName: (d) => d.searchName ?? "",
    operatorSubject: (input) => ({
      kind: "person" as const,
      label: typeof input.name === "string" ? input.name : "",
    }),
    handler: async (ctx, input) => {
      await ctx.step("searching", async () => {
        const name = typeof (input as { name?: string }).name === "string" ? (input as { name: string }).name : "";
        ctx.updateData({ searchName: name });
      });
    },
  }) as unknown as RegisteredWorkflow<z.infer<typeof PlInputSchema>, readonly string[]>;
}

function makeI9Stub(): RegisteredWorkflow<z.infer<typeof I9InputSchema>, readonly string[]> {
  return defineWorkflow({
    name: "i9-lookup",
    label: "I9 Lookup",
    code: "i9",
    archetype: "single",
    inputSubject: "name",
    systems: [],
    authSteps: false,
    steps: ["lookup"] as const,
    schema: I9InputSchema,
    runtimePolicy: I9_RUNTIME_POLICY,
    getId: (d) => d.id ?? "",
    getName: (d) => d.name ?? "",
    operatorSubject: (input) => {
      const r = input as { lastName?: string; firstName?: string };
      return { kind: "person" as const, label: `${r.lastName}, ${r.firstName}` };
    },
    handler: async (ctx) => {
      await ctx.step("lookup", async () => {});
    },
  }) as unknown as RegisteredWorkflow<z.infer<typeof I9InputSchema>, readonly string[]>;
}

const VERIFY_RECORDS: StubVerifyOcrRecord[] = [
  { formKind: "oath", sourcePage: 1, printedName: privateValue("name:17a6fb0c3906628f") + " A", employeeId: null, officerSigned: false },
  { formKind: "oath", sourcePage: 2, printedName: "Roe, Richard", employeeId: null, officerSigned: true },
  { formKind: "emergency-contact", sourcePage: 3, printedName: "Stone, Sam", employeeId: null },
];

test(
  "OCR verify → person-lookup + i9-lookup enrichment fan-out: projection correct",
  { timeout: 90_000 },
  async (t) => {
    const before = snapshotRealTracker();

    const rt = await createDelegationRuntime({
      workflows: [makePlStub() as never, makeI9Stub() as never],
      ocr: { formType: "verify" },
      idleTimeoutMs: 1_000,
    });
    t.onTestFinished(() => rt.cleanup());

    rt.stubOcr(VERIFY_RECORDS.map(rawVerifyRecordFromStub), []);

    const ocr = await rt.enqueueOcr({ fixturePath: FIXTURE_PDF, originalName: "detect-test.pdf" });

    await rt.waitForEvent("ocr:review-complete", { runId: ocr.runId, timeoutMs: 75_000 });

    await waitForQueue("person-lookup", rt.trackerDir, (st) => st.done.length >= 3);
    await waitForQueue("i9-lookup", rt.trackerDir, (st) => st.done.length >= 1);

    const kids = await rt.children(ocr.runId);
    const plKids = kids.filter((k) => k.workflow === "person-lookup");
    const i9Kids = kids.filter((k) => k.workflow === "i9-lookup");
    assert.equal(plKids.length, 3, "3 person-lookup children (one per named record)");
    assert.equal(
      i9Kids.length,
      1,
      "1 i9-lookup child (only the oath record with officerSigned:false)",
    );
    assert.equal(kids.length, 4, "exactly 4 enrichment children under the OCR verify run");
    assert.equal(new Set(kids.map((k) => k.runId)).size, 4, "no duplicate child runs in projection");

    const expectedPlIds = new Set([0, 1, 2].map((i) => `ocr-verify-${ocr.runId}-r${i}`));
    assert.deepEqual(
      new Set(plKids.map((k) => k.itemId)),
      expectedPlIds,
      "person-lookup itemIds follow ocr-verify-<runId>-r<idx>",
    );
    assert.deepEqual(
      new Set(i9Kids.map((k) => k.itemId)),
      new Set([`ocr-verify-i9-${ocr.runId}-r0`]),
      "i9-lookup itemId is ocr-verify-i9-<runId>-r0 (the blank-signer oath record)",
    );

    const dash = rt.dashboard();

    const ocrRow = dash.row("ocr", ocr.runId);
    assert.equal(ocrRow.archetype, "preview", "OCR verify parent row archetype is preview");
    assert.equal(ocrRow.title, "detect-test.pdf", "OCR (file kind) title is the PDF filename");
    assert.equal(ocrRow.subtitle, "<traceId>", "OCR (file kind) subtitle is the trace id");
    assert.equal(ocrRow.data.queueRowKind, "file", "OCR row is file-kind (pdf input)");
    assert.equal(ocrRow.data.__traceId, "<traceId>", "OCR row carries a (scrubbed) trace id");
    assert.equal(ocrRow.status, "done", "standalone OCR verify row completes done after person-lookup");

    const plTitleByItemId: Record<string, string> = {
      [`ocr-verify-${ocr.runId}-r0`]: privateValue("name:17a6fb0c3906628f") + " A",
      [`ocr-verify-${ocr.runId}-r1`]: "Roe, Richard",
      [`ocr-verify-${ocr.runId}-r2`]: "Stone, Sam",
    };
    for (const c of plKids) {
      const row = dash.row("person-lookup", c.runId);
      assert.equal(row.parentRunId, ocr.runId, `pl ${c.itemId} parentRunId === OCR runId`);
      assert.equal(row.archetype, "single", `pl ${c.itemId} keeps its natural single archetype`);
      assert.equal(row.data.queueRowKind, "person", `pl ${c.itemId} is person-kind (name input)`);
      assert.equal(row.title, plTitleByItemId[c.itemId], `pl ${c.itemId} title is the resolved name`);
      assert.equal(row.subtitle, "<traceId>", `pl ${c.itemId} subtitle is the trace id`);
      assert.equal(row.data.__traceId, "<traceId>", `pl ${c.itemId} carries a (scrubbed) trace id`);
      assert.equal(row.status, "done", `pl ${c.itemId} completed done`);
    }

    const i9 = i9Kids[0]!;
    const i9Row = dash.row("i9-lookup", i9.runId);
    assert.equal(i9Row.parentRunId, ocr.runId, "i9 child parentRunId === OCR runId");
    assert.equal(i9Row.archetype, "single", "i9 child keeps its natural single archetype");
    assert.equal(i9Row.data.queueRowKind, "person", "i9 child is person-kind (name input)");
    assert.equal(i9Row.title, privateValue("name:17a6fb0c3906628f"), "i9 child title is the parsed last, first name");
    assert.equal(i9Row.subtitle, "<traceId>", "i9 child subtitle is the trace id");
    assert.equal(i9Row.data.__traceId, "<traceId>", "i9 child carries a (scrubbed) trace id");
    assert.equal(i9Row.status, "done", "i9 child completed done");

    const plAnchor = dash.groupAnchor("person-lookup", ocr.runId);
    assert.equal(plAnchor.memberCount, 3, "person-lookup group anchor has 3 members");
    assert.equal(plAnchor.kind, "operation", "delegated person-lookup members render as an operation surface");
    assert.equal(plAnchor.subtitle, "<traceId>", "pl group anchor subtitle is the trace id");

    const i9Anchor = dash.groupAnchor("i9-lookup", ocr.runId);
    assert.equal(i9Anchor.memberCount, 1, "i9-lookup group anchor has 1 member");
    assert.equal(
      i9Anchor.kind,
      "operation",
      "a lone delegated i9-lookup member still renders as an operation surface (alwaysOperationDelegatedMembers)",
    );
    assert.equal(i9Anchor.subtitle, "<traceId>", "i9 group anchor subtitle is the trace id");

    await rt.cleanup();

    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ unchanged by the harness");
    assert.equal(existsSync(rt.trackerDir), false, "temp tracker dir removed by cleanup");
  },
);

test(
  "OCR verify → enrichment fan-out: cancelling the OCR parent mid-enrichment terminates cancelled (no hang)",
  { timeout: 60_000 },
  async (t) => {
    const before = snapshotRealTracker();
    const coordinator = createGateCoordinator();

    const gatedPl = makeGatedWorkflow(
      {
        name: "person-lookup",
        label: "Person Lookup",
        code: "pl",
        stages: ["searching"],
        gatedStages: ["searching"],
        archetype: "single",
        inputSubject: "name",
        runtimePolicy: PERSON_LOOKUP_WORKFLOW_RUNTIME_POLICY,
        initialData: (input) => ({ searchName: typeof input.name === "string" ? input.name : "" }),
        getId: (d) => d.searchName ?? "",
        getName: (d) => d.searchName ?? "",
      },
      coordinator,
    );
    const gatedPlTolerant = {
      ...gatedPl,
      config: { ...gatedPl.config, schema: PlInputSchema },
    } as unknown as typeof gatedPl;

    const i9 = makeGatedWorkflow(
      { name: "i9-lookup", label: "I9 Lookup", code: "i9", stages: ["lookup"], gatedStages: [], archetype: "single", inputSubject: "name", runtimePolicy: I9_RUNTIME_POLICY },
      coordinator,
    );
    const i9Tolerant = { ...i9, config: { ...i9.config, schema: I9InputSchema } } as unknown as typeof i9;

    const rt = await createDelegationRuntime({
      workflows: [gatedPlTolerant as never, i9Tolerant as never],
      ocr: { formType: "verify" },
      idleTimeoutMs: 1_000,
    });
    t.onTestFinished(() => rt.cleanup());

    coordinator.holdAll("person-lookup", "searching");

    const cancelRecords: StubVerifyOcrRecord[] = [
      { formKind: "oath", sourcePage: 1, printedName: privateValue("name:17a6fb0c3906628f") + " A", employeeId: null, officerSigned: false },
      { formKind: "emergency-contact", sourcePage: 2, printedName: "Stone, Sam", employeeId: null },
    ];
    rt.stubOcr(cancelRecords.map(rawVerifyRecordFromStub), []);

    const ocr = await rt.enqueueOcr({ fixturePath: FIXTURE_PDF, originalName: "detect-test.pdf" });

    await rt.waitForEvent("step:start", { step: "searching", count: 1, timeoutMs: 40_000 });

    await rt.cancel(ocr.runId);

    await rt.waitForEvent("run:terminal", { runId: ocr.runId, occasion: "cancelled", timeoutMs: 30_000 });
    await waitForQueue("ocr", rt.trackerDir, (st) => st.failed.some((i) => i.runId === ocr.runId));

    const ocrRow = rt.dashboard().row("ocr", ocr.runId);
    assert.equal(ocrRow.status, "failed", "cancelled OCR run is status failed");
    assert.equal(ocrRow.statusLabel, "Cancelled", "cancelled OCR run shows the Cancelled label");
    assert.equal(ocrRow.step, "cancelled", "cancelled OCR run step is cancelled");
    assert.equal(ocrRow.archetype, "preview", "cancelled OCR run keeps its preview archetype");
    assert.equal(ocrRow.title, "detect-test.pdf", "cancelled OCR run keeps its file-kind title");

    await rt.cleanup();
    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ unchanged by the harness");
    assert.equal(existsSync(rt.trackerDir), false, "temp tracker dir removed by cleanup");
  },
);
