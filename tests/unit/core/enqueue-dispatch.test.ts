import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert/strict";
import { z } from "zod";
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { buildHttpPendingData } from "@hr-automation/runtime/daemon/enqueue-dispatch";
import { personLookupWorkflow } from "@hr-automation/workflows/person-lookup/workflow";
import { separationsWorkflow } from "@hr-automation/workflows/separations/workflow";
import { emergencyContactWorkflow } from "@hr-automation/workflows/emergency-contact/workflow";

test("buildHttpPendingData: EID lookup HTTP enqueue seeds normalized display data", () => {
  const data = buildHttpPendingData(personLookupWorkflow, { name: "zaw, hein thant" });

  assert.equal(data.name, "zaw, hein thant");
  assert.equal(data.searchName, "Zaw, Hein Thant");
  assert.equal(data.__name, "Zaw, Hein Thant");
  assert.equal(data.__id, "Zaw, Hein Thant");
  assert.equal(data.__subject, "Zaw, Hein Thant");
});

test("buildHttpPendingData: person-lookup HTTP enqueue uses person/EID title without workflow prefix", () => {
  const byName = buildHttpPendingData(personLookupWorkflow, { name: "agook, martha" });
  const byEid = buildHttpPendingData(personLookupWorkflow, { emplId: "10733938" });

  assert.equal(byName.__subject, "Agook, Martha");
  assert.equal(byName.__queueTitle, "Agook, Martha");
  assert.equal(byName.__name, "Agook, Martha");
  assert.equal(byEid.__subject, "EID 10733938");
  assert.equal(byEid.__queueTitle, "EID 10733938");
  assert.equal(byEid.__name, "10733938");
});

test("buildHttpPendingData preserves workflow queue title metadata", () => {
  const wf = defineWorkflow({
    name: "queue-title-http-test",
    systems: [],
    steps: ["done"] as const,
    schema: z.object({ name: z.string() }),
    queueTitle: { kind: "single" },
    operatorSubject: (input) => ({ kind: "person", label: input.name }),
    handler: async () => {},
  });

  const data = buildHttpPendingData(wf, { name: privateValue("name:17a6fb0c3906628f") });

  assert.equal(data.__queueTitle, privateValue("name:17a6fb0c3906628f"));
  assert.equal(data.__queueTitleKind, "single");
});

test("buildHttpPendingData stamps a single separation enqueue as a single row", () => {
  const data = buildHttpPendingData(separationsWorkflow, { docId: "4025" });

  assert.equal(data.docId, "4025");
  // Operator subject is JUST the input value — the "Separation" workflow-name
  // prefix was removed 2026-07-01 (titles show what the row is about, not the
  // workflow). See src/domain/operator-subject.ts.
  assert.equal(data.__subject, "4025");
  assert.equal(data.archetype, "single");
});

test("buildHttpPendingData honors direct input-run batch row-shape hint", () => {
  const data = buildHttpPendingData(
    personLookupWorkflow,
    { name: privateValue("name:17a6fb0c3906628f"), __runtimeOptions: { rowShape: "operation-member" } },
    "input-run-batch-1",
  );

  assert.equal(data.searchName, privateValue("name:17a6fb0c3906628f"));
  assert.equal(data.archetype, "operation-member");
});

test("buildHttpPendingData: emergency-contact OCR fan-out seeds employeeName for member preview", () => {
  const data = buildHttpPendingData(emergencyContactWorkflow, {
    sourcePage: 2,
    employee: {
      name: "Akitsugu Uchida",
      employeeId: privateValue("id:dc6ad4b4ae480116"),
    },
    emergencyContact: {
      name: "Sara Garcia",
      relationship: "Parent",
      primary: true,
      sameAddressAsEmployee: true,
    },
    notes: [],
  });

  assert.equal(data.employeeName, "Akitsugu Uchida");
  assert.equal(data.emplId, privateValue("id:dc6ad4b4ae480116"));
  assert.equal(data.__name, "Akitsugu Uchida");
  assert.equal(data.contactName, "Sara Garcia");
});

test("personLookupWorkflow exposes the stable itemId deriver for HTTP enqueue", () => {
  assert.equal(
    personLookupWorkflow.config.deriveItemId?.({ name: "zaw, hein thant" }),
    "Zaw, Hein Thant",
  );
});
