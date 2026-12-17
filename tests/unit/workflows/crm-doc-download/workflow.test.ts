import { privateValue } from "../../../../src/private-data.js";
import { test, describe, vi } from "vitest";
import assert from "node:assert/strict";
import { join, dirname, basename } from "node:path";
import { CrmDocDownloadInputSchema } from "@hr-automation/contracts/inputs/crm-doc-download";
import { crmDocDownloadWorkflow } from "../../../../src/workflows/crm-doc-download/index.js";
import {
  resolveArchivePath,
  emplIdMatchesIdentity,
  emailMatchesIdentity,
} from "../../../../src/workflows/crm-doc-download/workflow.js";
import { PATHS } from "@hr-automation/services/config";
import * as crm from "../../../../src/systems/crm/index.js";

test("crm-doc-download schema accepts email-only utility runs", () => {
  const parsed = CrmDocDownloadInputSchema.parse({ email: "jane@example.edu" });
  assert.equal(parsed.email, "jane@example.edu");
  assert.deepEqual(parsed.docIndices, undefined);
});

test("crm-doc-download schema accepts EID-only utility runs", () => {
  const parsed = CrmDocDownloadInputSchema.parse({ emplId: "10873698" });
  assert.equal(parsed.emplId, "10873698");
  assert.deepEqual(parsed.docIndices, undefined);
});

test("crm-doc-download schema accepts delegated display fields", () => {
  const parsed = CrmDocDownloadInputSchema.parse({
    email: "jane@example.edu",
    firstName: "Jane",
    lastName: "Doe",
    middleName: "A",
    parentSubject: "Onboarding: jane@example.edu",
    taskGroupId: "parent-run-1",
    docIndices: [0, 2],
  });
  assert.equal(parsed.lastName, "Doe");
  assert.deepEqual(parsed.docIndices, [0, 2]);
});

test("crm-doc-download schema accepts a lived name override", () => {
  const parsed = CrmDocDownloadInputSchema.parse({
    emplId: "10873698",
    firstName: "John",
    lastName: "Smith",
    livedName: "Johnny",
  });
  assert.equal(parsed.livedName, "Johnny");
});

test("crm-doc-download workflow is a utility workflow with CRM auth", () => {
  assert.equal(crmDocDownloadWorkflow.config.name, "crm-doc-download");
  assert.deepEqual(crmDocDownloadWorkflow.config.systems.map((s) => s.id), ["crm"]);
  assert.equal(crmDocDownloadWorkflow.config.authSteps, true);
  assert.deepEqual(crmDocDownloadWorkflow.config.steps, ["search-record", "download", "archive"]);
  assert.equal(
    crmDocDownloadWorkflow.config.getId?.({ email: "jane@example.edu" }),
    "jane@example.edu",
  );
  assert.equal(
    crmDocDownloadWorkflow.config.getId?.({ emplId: "10873698" }),
    "10873698",
  );
  assert.equal(
    crmDocDownloadWorkflow.config.deriveItemId?.({ emplId: "10873698" }),
    "10873698",
  );
});

test("a search retry returns to the results page after a record navigation timeout", async (t) => {
  t.onTestFinished(() => { vi.restoreAllMocks(); });
  let onResults = false;
  let attempts = 0;
  vi.spyOn(crm, "searchCrmOnboardingRecords").mockImplementation(async () => {
    onResults = true;
  });
  vi.spyOn(crm, "selectLatestResult").mockImplementation(async () => {
    assert.equal(onResults, true, "selection must start on search results");
    onResults = false;
    if (++attempts === 1) throw new Error("navigation timed out after opening record");
  });
  vi.spyOn(crm, "extractField").mockResolvedValue("jane@example.edu");
  const reachedDownload = new Error("search and identity verified");
  const ctx = {
    page: async () => ({}),
    updateData: () => {},
    step: async (name: string, fn: () => Promise<unknown>) => {
      if (name === "download") throw reachedDownload;
      return fn();
    },
    retry: async (fn: () => Promise<unknown>) => {
      try {
        return await fn();
      } catch {
        return fn();
      }
    },
  };
  await assert.rejects(
    crmDocDownloadWorkflow.config.handler(ctx as never, {
      email: "jane@example.edu", firstName: "Jane", lastName: "Doe",
    }),
    (error) => error === reachedDownload,
  );
  assert.equal(attempts, 2);
});

describe("emplIdMatchesIdentity", () => {
  test("matches when the record EID equals the target EID", () => {
    assert.equal(emplIdMatchesIdentity("10873698", "10873698"), true);
  });

  test("matches through non-digit formatting on either side", () => {
    assert.equal(emplIdMatchesIdentity(" 108-73698 ", "10873698"), true);
  });

  test("rejects a different EID (the CRM fuzzy-search wrong-person case)", () => {
    assert.equal(emplIdMatchesIdentity("99999999", "10873698"), false);
  });

  test("rejects a null/empty record EID rather than treating it as a match", () => {
    assert.equal(emplIdMatchesIdentity(null, "10873698"), false);
    assert.equal(emplIdMatchesIdentity("", "10873698"), false);
  });
});

describe("emailMatchesIdentity", () => {
  test("matches when any candidate email equals the target, case-insensitively", () => {
    assert.equal(
      emailMatchesIdentity([null, "Jane.Doe@Example.EDU"], "jane.doe@example.edu"),
      true,
    );
  });

  test("matches on the first candidate even when others are null", () => {
    assert.equal(emailMatchesIdentity(["jane@example.edu", null], "jane@example.edu"), true);
  });

  test("rejects when no candidate matches (the wrong-person case)", () => {
    assert.equal(
      emailMatchesIdentity(["someone.else@example.edu", null], "jane@example.edu"),
      false,
    );
  });

  test("rejects when both candidates are absent", () => {
    assert.equal(emailMatchesIdentity([null, undefined], "jane@example.edu"), false);
  });
});

describe("resolveArchivePath", () => {
  const folder = join(PATHS.onboardingDocsDir, "Smith, John (Johnny) Michael EID");

  test("standalone run → its own zip next to and named after the folder", () => {
    const archive = resolveArchivePath(folder, undefined);
    assert.equal(dirname(archive), PATHS.onboardingDocsDir);
    assert.equal(basename(archive), "Smith, John (Johnny) Michael EID.zip");
  });

  test("batched run → one combined zip in the onboarding dir, keyed by the batch run id", () => {
    const archive = resolveArchivePath(folder, "a3f10b2c-9d4e-4f6a-8b1c-1122334455ff");
    assert.equal(dirname(archive), PATHS.onboardingDocsDir);
    assert.match(basename(archive), /^Onboarding Docs \d{4}-\d{2}-\d{2} a3f10b2c\.zip$/);
  });

  test("all members of one batch resolve the SAME archive path", () => {
    const parentRunId = "ffffffff-0000-1111-2222-333344445555";
    const a = resolveArchivePath(join(PATHS.onboardingDocsDir, privateValue("name:17a6fb0c3906628f") + " EID"), parentRunId);
    const b = resolveArchivePath(join(PATHS.onboardingDocsDir, "Roe, Rick EID"), parentRunId);
    assert.equal(a, b);
  });
});
