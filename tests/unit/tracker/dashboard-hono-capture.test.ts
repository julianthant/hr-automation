import { createDashboardContext } from "@hr-automation/server/listener";
import { afterEach, beforeEach, test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { createDashboardHonoApp } from "../../../apps/server/src/http/app.js";
import { closeStateDbForTests, openStateDb } from "@hr-automation/tracker/state/db";
import {
  captureRegistrations,
  makeCaptureFinalize,
} from "@hr-automation/operations/capture/state";
import { rostersDir } from "@hr-automation/tracker/paths";
import type { CaptureSession } from "@hr-automation/services/capture/sessions";

let dir: string;
let previousPublicUrl: string | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hono-capture-"));
  previousPublicUrl = process.env.CAPTURE_PUBLIC_URL;
  process.env.CAPTURE_PUBLIC_URL = "http://127.0.0.1:3838";
});

afterEach(() => {
  if (previousPublicUrl === undefined) delete process.env.CAPTURE_PUBLIC_URL;
  else process.env.CAPTURE_PUBLIC_URL = previousPublicUrl;
  closeStateDbForTests(dir);
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
});

function app() {
  return createDashboardHonoApp(createDashboardContext({ dir, stateDb: openStateDb(dir), port: 3838 }));
}

test("Hono capture start creates a manifest-visible session", async () => {
  const start = await app().request("/api/capture/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: "oath-signature", contextHint: "paper oath" }),
  });
  assert.equal(start.status, 200);
  const startBody = await start.json() as { ok: boolean; token: string; captureUrl: string };
  assert.equal(startBody.ok, true);
  assert.match(startBody.captureUrl, /^http:\/\/127\.0\.0\.1:3838\/capture\//);

  const manifest = await app().request(`/api/capture/manifest/${startBody.token}`);
  assert.equal(manifest.status, 200);
  const manifestBody = await manifest.json() as { ok: boolean; workflow: string; contextHint?: string };
  assert.equal(manifestBody.ok, true);
  assert.equal(manifestBody.workflow, "oath-signature");
  assert.equal(manifestBody.contextHint, "paper oath");
});

test("Hono capture upload missing file returns 400", async () => {
  const start = await app().request("/api/capture/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: "oath-signature" }),
  });
  const { token } = await start.json() as { token: string };
  const body = new FormData();
  const upload = await app().request(`/api/capture/upload?token=${token}`, { method: "POST", body });
  assert.equal(upload.status, 400);
  assert.deepEqual(await upload.json(), { ok: false, error: "missing 'file' part" });
});

test("Hono capture registry returns label + formType per entry", async () => {
  const res = await app().request("/api/capture/registry");
  assert.equal(res.status, 200);
  const body = await res.json() as Record<string, { label: string; formType: string }>;
  assert.equal(body["oath-signature"].label, "Capture paper roster");
  assert.equal(body["oath-signature"].formType, "oath");
  assert.equal(body["emergency-contact"].label, "Capture emergency contact forms");
  assert.equal(body["emergency-contact"].formType, "emergency-contact");
});

/** A minimal CaptureSession stub with a finalized PDF, for finalize tests. */
function fakeFinalizedSession(over: Partial<CaptureSession>): CaptureSession {
  return {
    sessionId: "11111111-2222-3333-4444-555555555555",
    token: "tok",
    workflow: "oath-signature",
    createdAt: 0,
    expiresAt: 0,
    state: "finalizing",
    photos: [],
    pdfPath: "/tmp/fake.pdf",
    onFinalize: async () => {},
    ...over,
  } as CaptureSession;
}

/**
 * Captures the `formType` the prepare handler is invoked with, via the
 * `buildPrepareHandler` test seam — proving `makeCaptureFinalize` resolves it
 * from the declarative `captureRegistrations` entry (or `session.formType` for
 * `ocr`), NOT a hardcoded per-workflow branch.
 */
function finalizeAndCaptureFormType(session: CaptureSession): Promise<string | undefined> {
  let seen: string | undefined;
  const finalize = makeCaptureFinalize(dir, {
    buildPrepareHandler: () => async (input) => {
      seen = input.formType;
      return { kind: "accepted", value: { ok: true, sessionId: input.sessionId ?? "", runId: "r" } };
    },
  });
  return finalize(session).then(() => seen);
}

test("makeCaptureFinalize resolves oath-signature formType from the registration", async () => {
  assert.equal(captureRegistrations["oath-signature"].formType, "oath");
  const seen = await finalizeAndCaptureFormType(fakeFinalizedSession({ workflow: "oath-signature" }));
  assert.equal(seen, "oath");
});

// ISS-002 (e2e run 20260618-2146): makeCaptureFinalize resolved the roster via
// resolveRosterDirs() with NO arg, defaulting to `.tracker` instead of the active
// tracker dir. Under a non-default tracker root it found no roster, fell back to
// rosterMode "download" (the forbidden SharePoint-download fallback), and the
// capture->OCR prepare then threw — silently swallowed by onFinalize's catch.
test("makeCaptureFinalize resolves the roster from the PASSED tracker dir, not the .tracker default (ISS-002)", async () => {
  mkdirSync(rostersDir(dir), { recursive: true });
  writeFileSync(join(rostersDir(dir), "fixture-roster.xlsx"), "stub");
  let seen: { rosterMode?: string; rosterPath?: string } = {};
  const finalize = makeCaptureFinalize(dir, {
    buildPrepareHandler: () => async (input) => {
      const i = input as { rosterMode?: string; rosterPath?: string; sessionId?: string };
      seen = { rosterMode: i.rosterMode, rosterPath: i.rosterPath };
      return { kind: "accepted", value: { ok: true, sessionId: i.sessionId ?? "", runId: "r" } };
    },
  });
  await finalize(fakeFinalizedSession({ workflow: "oath-signature" }));
  assert.equal(seen.rosterMode, "existing");
  assert.ok(
    seen.rosterPath !== undefined && seen.rosterPath.startsWith(dir),
    `rosterPath ${seen.rosterPath} should resolve under the passed tracker dir ${dir}`,
  );
});

test("makeCaptureFinalize resolves emergency-contact formType from the registration", async () => {
  assert.equal(captureRegistrations["emergency-contact"].formType, "emergency-contact");
  const seen = await finalizeAndCaptureFormType(fakeFinalizedSession({ workflow: "emergency-contact" }));
  assert.equal(seen, "emergency-contact");
});

/**
 * ISS-001 (e2e run 20260625-0332): makeCaptureFinalize omitted `targetWorkflow`,
 * so a captured oath/EC roster landed as a STANDALONE OCR (trace `oc-`, no
 * operation coordinator, no parentRunId) instead of the workflow operation the
 * capture button implies. Standalone OCR has no approve flow, so the captured
 * doc could never fan out signers/EC fills. The finalize MUST forward the
 * registration's `targetWorkflow` into the prepare call so a captured doc
 * becomes an operation (os-/ec-) identical to a PDF upload through the RunModal.
 */
function finalizeAndCaptureTargetWorkflow(session: CaptureSession): Promise<string | undefined> {
  let seen: string | undefined;
  const finalize = makeCaptureFinalize(dir, {
    buildPrepareHandler: () => async (input) => {
      seen = (input as { targetWorkflow?: string }).targetWorkflow;
      return { kind: "accepted", value: { ok: true, sessionId: input.sessionId ?? "", runId: "r" } };
    },
  });
  return finalize(session).then(() => seen);
}

test("makeCaptureFinalize forwards targetWorkflow=oath-signature from the registration (ISS-001)", async () => {
  assert.equal(captureRegistrations["oath-signature"].targetWorkflow, "oath-signature");
  const seen = await finalizeAndCaptureTargetWorkflow(fakeFinalizedSession({ workflow: "oath-signature" }));
  assert.equal(seen, "oath-signature");
});

test("makeCaptureFinalize forwards targetWorkflow=emergency-contact from the registration (ISS-001)", async () => {
  assert.equal(captureRegistrations["emergency-contact"].targetWorkflow, "emergency-contact");
  const seen = await finalizeAndCaptureTargetWorkflow(fakeFinalizedSession({ workflow: "emergency-contact" }));
  assert.equal(seen, "emergency-contact");
});

test("makeCaptureFinalize falls back to session.formType for an unregistered ocr workflow", async () => {
  assert.equal(captureRegistrations["ocr"], undefined);
  const seen = await finalizeAndCaptureFormType(
    fakeFinalizedSession({ workflow: "ocr", formType: "verify" }),
  );
  assert.equal(seen, "verify");
});

test("makeCaptureFinalize does not prepare when no formType can be resolved", async () => {
  let called = false;
  const finalize = makeCaptureFinalize(dir, {
    buildPrepareHandler: () => async (input) => {
      called = true;
      return { kind: "accepted", value: { ok: true, sessionId: input.sessionId ?? "", runId: "r" } };
    },
  });
  await finalize(fakeFinalizedSession({ workflow: "not-registered" }));
  assert.equal(called, false);
});

// ISS-009 (e2e run 20260622): makeCaptureFinalize handed the bundled PDF to the
// shared OCR prepare path with NO `pdfFileId`. The OCR orchestrator now REQUIRES
// it (legacy page-images path removed) and throws "OCR: pdfFileId is required",
// which onFinalize's catch swallowed — so a capture finalize produced NO
// operation/OCR-prep row at all. The RunModal upload route registers the PDF
// (registerLocalFile → UUID attachment id) and passes pdfFileId; capture never
// did. Fix: register the bundled PDF in makeCaptureFinalize and pass pdfFileId.
test("makeCaptureFinalize registers the bundled PDF and passes a non-empty pdfFileId (ISS-009)", async () => {
  // A real (tiny) PDF on disk so the production registerLocalFile path runs —
  // it only hashes the bytes, it does not parse the PDF.
  const pdfPath = join(dir, "bundled-capture.pdf");
  writeFileSync(pdfPath, "%PDF-1.4\n%capture-bundle-fixture\n");

  let seen: { pdfFileId?: string } = {};
  const finalize = makeCaptureFinalize(dir, {
    buildPrepareHandler: () => async (input) => {
      seen = { pdfFileId: (input as { pdfFileId?: string }).pdfFileId };
      return { kind: "accepted", value: { ok: true, sessionId: input.sessionId ?? "", runId: "r" } };
    },
  });
  await finalize(fakeFinalizedSession({ workflow: "oath-signature", pdfPath }));

  assert.ok(
    typeof seen.pdfFileId === "string" && seen.pdfFileId.length > 0,
    `prepare input must carry a non-empty pdfFileId, got ${JSON.stringify(seen.pdfFileId)}`,
  );
  // registerLocalFile returns an attachment UUID; the content hash lives in the
  // separate file_blobs projection.
  assert.match(seen.pdfFileId!, /^[a-f0-9-]{36}$/);
});
