import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildWorkflowRunProjection } from "@hr-automation/domain/workflow-runtime/projection";
import { effectiveMetadata } from "@hr-automation/operations/workflow-presentation/effective";
import {
  writeOverride,
  deleteOverride,
} from "@hr-automation/tracker/workflow-presentation/override-store";
import { getAll } from "@hr-automation/runtime/kernel/registry";
import type { TrackerEntry } from "@hr-automation/tracker/jsonl";

import "@hr-automation/workflows/person-lookup/workflow";
import "@hr-automation/workflows/crm-doc-download/workflow";
import "@hr-automation/workflows/emergency-contact/workflow";
import "@hr-automation/workflows/i9-lookup/workflow";
import "@hr-automation/workflows/oath-signature/workflow";
import "@hr-automation/workflows/oath-upload/workflow";
import "@hr-automation/workflows/ocr/workflow";
import "@hr-automation/workflows/onboarding/workflow";
import "@hr-automation/workflows/old-kronos-reports/workflow";
import "@hr-automation/workflows/separations/workflow";
import "@hr-automation/workflows/sharepoint-download/workflow";
import "@hr-automation/workflows/work-study/workflow";

function entry(
  overrides: Partial<TrackerEntry> & Pick<TrackerEntry, "workflow" | "id" | "status">,
): TrackerEntry {
  return {
    timestamp: "2026-05-20T12:00:00.000Z",
    step: "searching",
    ...overrides,
  } as TrackerEntry;
}

describe("override-changes-projection (Task 6.2)", () => {
  describe("member case — oath-signature delegation naming", () => {
    it("write override → projection CHANGES; delete override → projection REVERTS to baseline", (t) => {
      const dir = mkdtempSync(join(tmpdir(), "wfpres-member-"));
      t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

      const all = getAll();
      const oathMeta = all.find((m) => m.name === "oath-signature");
      assert.ok(oathMeta, "oath-signature must be registered");

      const member = entry({
        workflow: "oath-signature",
        id: "signer-001",
        runId: "signer-run-001",
        parentRunId: "op-run-001",
        status: "running",
        data: {
          archetype: "single",
          queueRowKind: "person",
          name: privateValue("name:17a6fb0c3906628f"),
          emplId: privateValue("id:dfa73f9264a72c07"),
          __traceId: "os-120000-abcd",
        },
      });

      const baseline = buildWorkflowRunProjection(member, {});
      assert.equal(baseline.title, privateValue("name:17a6fb0c3906628f"), "baseline title = person name");
      assert.equal(baseline.subtitle, privateValue("id:dfa73f9264a72c07"), "baseline subtitle = EID (eid-else-trace default)");

      writeOverride(dir, "oath-signature", {
        presentation: {
          delegation: {
            memberTitle: { scheme: "custom-template", template: "{name} — Signer" },
            memberSubtitle: { scheme: "trace-only" },
          },
        },
      });

      const eff = effectiveMetadata(oathMeta, dir);
      assert.deepEqual(
        eff.presentation?.delegation?.memberTitle,
        { scheme: "custom-template", template: "{name} — Signer" },
        "effectiveMetadata.presentation.delegation.memberTitle == override",
      );
      assert.deepEqual(
        eff.presentation?.delegation?.memberSubtitle,
        { scheme: "trace-only" },
        "effectiveMetadata.presentation.delegation.memberSubtitle == override",
      );

      const overridden = buildWorkflowRunProjection(member, {
        resolvePresentation: () => eff.presentation,
      });

      assert.equal(
        overridden.title,
        privateValue("name:17a6fb0c3906628f") + " — Signer",
        "overridden title = template rendered",
      );
      assert.equal(
        overridden.subtitle,
        "os-120000-abcd",
        "overridden subtitle = trace id",
      );

      assert.notEqual(overridden.title, baseline.title, "title CHANGED from baseline");
      assert.notEqual(overridden.subtitle, baseline.subtitle, "subtitle CHANGED from baseline");

      const deleted = deleteOverride(dir, "oath-signature");
      assert.ok(deleted, "deleteOverride returned true (file existed)");

      const eff2 = effectiveMetadata(oathMeta, dir);
      const reverted = buildWorkflowRunProjection(member, {
        resolvePresentation: () => eff2.presentation,
      });

      assert.deepEqual(
        { title: reverted.title, subtitle: reverted.subtitle },
        { title: baseline.title, subtitle: baseline.subtitle },
        "reverted projection equals baseline",
      );
    });
  });

  describe("prep case — ocr delegation naming", () => {
    it("write prepTitle override → title CHANGES, subtitle unchanged; delete → title REVERTS", (t) => {
      const dir = mkdtempSync(join(tmpdir(), "wfpres-prep-"));
      t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

      const all = getAll();
      const ocrMeta = all.find((m) => m.name === "ocr");
      assert.ok(ocrMeta, "ocr must be registered");

      const prep = entry({
        workflow: "ocr",
        id: "ocr-prep-001",
        runId: "ocr-run-001",
        status: "running",
        step: "awaiting-approval",
        data: {
          archetype: "preview",
          queueRowKind: "file",
          mode: "prepare",
          formType: "oath",
          pdfOriginalName: "oath-batch.pdf",
          __traceId: "oc-130000-e1f2",
        },
      });

      const baseline = buildWorkflowRunProjection(prep, {});
      assert.equal(baseline.title, "oath-batch.pdf", "baseline title = pdf filename");

      writeOverride(dir, "ocr", {
        presentation: {
          delegation: {
            prepTitle: {
              scheme: "custom-template",
              template: "{pdfOriginalName} — Review",
            },
          },
        },
      });

      const eff = effectiveMetadata(ocrMeta, dir);
      assert.deepEqual(
        eff.presentation?.delegation?.prepTitle,
        { scheme: "custom-template", template: "{pdfOriginalName} — Review" },
        "effectiveMetadata.presentation.delegation.prepTitle == override",
      );

      const overridden = buildWorkflowRunProjection(prep, {
        resolvePresentation: () => eff.presentation,
      });

      assert.equal(
        overridden.title,
        "oath-batch.pdf — Review",
        "overridden title = template rendered",
      );

      assert.equal(
        overridden.subtitle,
        baseline.subtitle,
        "overridden subtitle == baseline subtitle (prepTitle does not affect subtitle)",
      );

      assert.notEqual(overridden.title, baseline.title, "title CHANGED from baseline");

      const deleted = deleteOverride(dir, "ocr");
      assert.ok(deleted, "deleteOverride returned true (file existed)");

      const eff2 = effectiveMetadata(ocrMeta, dir);
      const reverted = buildWorkflowRunProjection(prep, {
        resolvePresentation: () => eff2.presentation,
      });

      assert.equal(reverted.title, baseline.title, "reverted title == baseline title");
    });
  });

  describe("top-level case — work-study naming (Task 6.3, the SHADOWED surface)", () => {
    it("write naming override → top-level projection CHANGES; delete → REVERTS to baseline", (t) => {
      const dir = mkdtempSync(join(tmpdir(), "wfpres-toplevel-"));
      t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

      const all = getAll();
      const wsMeta = all.find((m) => m.name === "work-study");
      assert.ok(wsMeta, "work-study must be registered");

      const row = entry({
        workflow: "work-study",
        id: "ws-person-001",
        runId: "ws-run-001",
        status: "running",
        data: {
          archetype: "single",
          queueRowKind: "person",
          name: privateValue("name:17a6fb0c3906628f"),
          emplId: "20001234",
          __traceId: "ws-140000-9f3a",
        },
      });

      const baseline = buildWorkflowRunProjection(row, {});
      assert.equal(baseline.title, privateValue("name:17a6fb0c3906628f"), "baseline title = person name");
      assert.equal(baseline.subtitle, "20001234", "baseline subtitle = EID (eid-else-trace default)");

      writeOverride(dir, "work-study", {
        presentation: {
          naming: {
            title: { scheme: "custom-template", template: "{name} · Work-Study" },
            subtitle: { scheme: "trace-only" },
          },
        },
      });

      const eff = effectiveMetadata(wsMeta, dir);
      assert.deepEqual(
        eff.presentation?.naming?.title,
        { scheme: "custom-template", template: "{name} · Work-Study" },
        "effectiveMetadata.presentation.naming.title == override",
      );
      assert.deepEqual(
        eff.presentation?.naming?.subtitle,
        { scheme: "trace-only" },
        "effectiveMetadata.presentation.naming.subtitle == override",
      );

      const overridden = buildWorkflowRunProjection(row, {
        resolvePresentation: () => eff.presentation,
      });

      assert.equal(
        overridden.title,
        privateValue("name:17a6fb0c3906628f") + " · Work-Study",
        "overridden title = top-level custom template rendered",
      );
      assert.equal(
        overridden.subtitle,
        "ws-140000-9f3a",
        "overridden subtitle = trace id (only reachable via naming)",
      );

      assert.notEqual(overridden.title, baseline.title, "title CHANGED from baseline (was shadowed)");
      assert.notEqual(overridden.subtitle, baseline.subtitle, "subtitle CHANGED from baseline (was shadowed)");

      const deleted = deleteOverride(dir, "work-study");
      assert.ok(deleted, "deleteOverride returned true (file existed)");

      const eff2 = effectiveMetadata(wsMeta, dir);
      const reverted = buildWorkflowRunProjection(row, {
        resolvePresentation: () => eff2.presentation,
      });

      assert.deepEqual(
        { title: reverted.title, subtitle: reverted.subtitle },
        { title: baseline.title, subtitle: baseline.subtitle },
        "reverted top-level projection equals baseline (default naming round-trips byte-identical)",
      );
    });
  });
});
