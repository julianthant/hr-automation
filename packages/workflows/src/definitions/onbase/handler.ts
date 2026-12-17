import type { Page } from "playwright";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { log } from "@hr-automation/tracker/log";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { getRegisteredFile } from "@hr-automation/tracker/files/files";
import { loginToOnBase } from "@hr-automation/systems/auth/login";
import { assertDisplayedIdentity } from "@hr-automation/systems/common";
import { extractPdfPage } from "@hr-automation/services/ocr/pdf-pages";
import {
  openImportDocument,
  selectDocumentType,
  selectFileType,
  ensureKeyset,
  chooseFile,
  lookupEmployeeViaKeyset,
  readRequiredKeywordValues,
  fillKeyword,
  setDocumentName,
  waitForImportEnabled,
  clickImport,
  classifyOnbasePage,
  OnbasePageStateError,
  ONBASE_PDF_FILE_TYPE,
  ONBASE_EMPLOYEE_LOOKUP_KEYSET,
} from "@hr-automation/systems/onbase";
import { OnbaseInputSchema, type OnbaseInput } from "./schema.js";

export const onbaseSteps = [
  "authenticate",
  "prepare-import",
  "fill-keywords",
  "import",
] as const;
export type OnbaseSteps = typeof onbaseSteps;

export interface OnbaseHandlerOpts {
  trackerDir?: string;
  /** Replaces the registered-file → storage-path resolution (tests). */
  _resolvePdfPathOverride?: (input: OnbaseInput, trackerDir: string | undefined) => string;
  /** Replaces `ctx.page("onbase")` (tests / stub mode with `systems: []`). */
  _pageOverride?: () => Promise<Page>;
}

/**
 * Map the fallback fields onto their OnBase keyword labels. Used only when the
 * Employee Lookup keyset comes up empty (bad/unknown UCPath ID) — normally the
 * keyset autofills every one of these. Document Name is set unconditionally
 * elsewhere; UCPath ID is already entered.
 */
const fallbackCorrectionsSchema = OnbaseInputSchema.pick({
  lastName: true, firstName: true, middleName: true, suffix: true,
  departmentName: true, departmentCode: true,
  viceChancellor: true, viceChancellorCode: true,
});

export function fallbackKeywordValues(
  original: OnbaseInput,
  corrections: Record<string, unknown> = {},
): Record<string, string | undefined> {
  const input = { ...original, ...fallbackCorrectionsSchema.parse(corrections) };
  return {
    "Last Name": input.lastName,
    "First Name": input.firstName,
    "Middle Name": input.middleName,
    Suffix: input.suffix,
    "Department Name": input.departmentName,
    "Department Code": input.departmentCode,
    "Vice Chancellor": input.viceChancellor,
    "Vice Chancellor Code": input.viceChancellorCode,
  };
}

/** Resolve the combined PDF's on-disk path from its registered-file id. */
function resolvePdfPath(input: OnbaseInput, trackerDir: string | undefined): string {
  let db: ReturnType<typeof openControlDb> | undefined;
  try {
    db = openControlDb({ trackerDir });
    const registered = getRegisteredFile(db.db, input.pdfFileId);
    if (!registered) {
      throw new Error(
        `onbase: no registered file for pdfFileId=${input.pdfFileId} (UCPath ID ${input.ucpathId})`,
      );
    }
    return registered.storagePath;
  } finally {
    db?.close();
  }
}

/**
 * Import one person's Emergency Contact document into OnBase.
 *
 * Happy path: open Import Document → select doc type + File Type PDF + Employee
 * Lookup keyset → attach this person's single page (confirmed via the Document
 * Queue) → run the Employee Lookup MODAL (`lookupEmployeeViaKeyset` — fill the
 * modal's UCPath ID → Find → Select Employee, which autofills every keyword) →
 * set Document Name constant → verify the required keywords are filled →
 * Import. On a genuine keyset no-match, fill what fallback data can supply and
 * fail loud on anything still missing. Reviewed edit-and-resume values may
 * supply Department/VC keywords after independent verification.
 */
export async function onbaseHandler(
  ctx: Ctx<OnbaseSteps, OnbaseInput>,
  input: OnbaseInput,
  opts: OnbaseHandlerOpts = {},
): Promise<void> {
  const trackerDir = opts.trackerDir ?? ctx.trackerDir;
  const page = opts._pageOverride ? await opts._pageOverride() : await ctx.page("onbase");

  ctx.updateData({
    ucpathId: input.ucpathId,
    employeeName: input.employeeName ?? "",
    documentType: input.documentType,
    sourcePage: input.sourcePage,
    ...(input.pdfOriginalName ? { pdfOriginalName: input.pdfOriginalName } : {}),
    ...(input.dryRun ? { dryRun: true } : {}),
  });

  await ctx.step("authenticate", async () => {
    // Deferred auth: the fan-out child only Duos here, after OCR approval.
    // loginToOnBase is idempotent — a daemon Duos once and reuses the session.
    const ok = await loginToOnBase(page, ctx.workflowInstance, ctx.signal);
    if (!ok) throw new Error("OnBase authentication failed");
  });

  await ctx.step("prepare-import", async () => {
    await openImportDocument(page);
    await selectDocumentType(page, input.documentType);
    await selectFileType(page, ONBASE_PDF_FILE_TYPE);
    await ensureKeyset(page, ONBASE_EMPLOYEE_LOOKUP_KEYSET);

    const pdfPath = (opts._resolvePdfPathOverride ?? resolvePdfPath)(input, trackerDir);
    const pageBytes = await extractPdfPage(pdfPath, input.sourcePage);
    await chooseFile(page, {
      name: `${input.ucpathId}-p${input.sourcePage}.pdf`,
      mimeType: "application/pdf",
      buffer: Buffer.from(pageBytes),
    });
  });

  let autofilled = false;
  await ctx.step("fill-keywords", async () => {
    // "no-match" is a DATA outcome (unknown/mis-OCR'd UCPath ID). A stalled
    // keyset postback THROWS inside lookupEmployeeViaKeyset instead, so a slow
    // cluster is retried by the kernel — never mislabeled "person not found".
    autofilled = (await lookupEmployeeViaKeyset(page, input.ucpathId)) === "selected";
    await setDocumentName(page, input.documentName);

    if (!autofilled) {
      const fallback = fallbackKeywordValues(input, ctx.data);
      for (const [label, value] of Object.entries(fallback)) {
        if (value && value.trim()) await fillKeyword(page, label, value.trim());
      }
    }

    const values = await readRequiredKeywordValues(page);

    // Pre-import identity gate: when the Employee Lookup keyset SELECTED an
    // employee it autofills every keyword — including the UCPath ID — from the
    // SELECTED record, so a wrong/stale selection (batch reuse, a fuzzy modal
    // pick) surfaces here as a UCPath ID that differs from the one we intend to
    // file against. Confirm they match BEFORE the irreversible Import; fail loud
    // on a mismatch. Only meaningful on the autofilled path (a no-match fallback
    // fills the UCPath ID from OCR itself and the blank-required check below
    // catches an unrecovered miss).
    if (autofilled) {
      await assertDisplayedIdentity({
        expected: input.ucpathId,
        context: `OnBase import (page ${input.sourcePage})`,
        mode: "exact",
        extract: async () => values["UCPath ID"] ?? null,
      });
    }

    // Fail loud if any required ("red") keyword is still blank — never import an
    // incompletely-keyed document. Department Name/Code + Vice Chancellor +/code
    // must be supplied by Employee Lookup or reviewed correction data; a
    // keyset miss without those values cannot proceed.
    const missing = Object.entries(values)
      .filter(([, v]) => !v.trim())
      .map(([label]) => label);
    if (missing.length > 0) {
      throw new Error(
        autofilled
          ? `OnBase: required keyword(s) still empty after Employee Lookup for UCPath ID ${input.ucpathId}: ${missing.join(", ")}`
          : `OnBase: UCPath ID ${input.ucpathId} was not found in the Employee Lookup keyset (no matching employee), and OCR fallback cannot supply keyset-only fields: ${missing.join(", ")}`,
      );
    }
    ctx.updateData({ keysetAutofilled: autofilled ? "true" : "false" });
  });

  await ctx.step("import", async () => {
    // Wait-for-enabled (not a single sample): enablement commits via an async
    // postback after the attach, and a transient disabled read would fail a
    // valid import. Asserted in dry runs too — a dry run proves the form was
    // genuinely importable, minus the click.
    const importReady = await waitForImportEnabled(page);
    if (input.dryRun) {
      await ctx.screenshot({ kind: "form", label: "onbase-dry-run-pre-import" });
      if (!importReady) {
        throw new Error(
          `OnBase: Import button never enabled for UCPath ID ${input.ucpathId} (dry run) — form is not importable.`,
        );
      }
      ctx.updateData({ status: "Dry Run Complete" });
      log.success(
        `OnBase dry run complete for UCPath ID ${input.ucpathId} — Import skipped.`,
      );
      return;
    }
    if (!importReady) {
      throw new Error(
        `OnBase: Import button disabled for UCPath ID ${input.ucpathId} — refusing to import.`,
      );
    }
    await clickImport(page);
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

    // Assert the Import postback did NOT land on an ASP.NET error page. OnBase's
    // clustered WebForms backend intermittently returns a ViewState-MAC failure
    // (or 403 / session logout) on postback; without this check the run would
    // falsely report "Imported" for a document that never filed. Throwing lets
    // the kernel retry the item from a fresh auth + fresh form.
    const landing = await classifyOnbasePage(page);
    if (landing !== "authenticated" && landing !== "unknown") {
      await ctx.screenshot({ kind: "form", label: "onbase-import-error" });
      throw new OnbasePageStateError(landing, "import");
    }

    await ctx.screenshot({ kind: "form", label: "onbase-imported" });
    ctx.updateData({ status: "Imported" });
    log.success(`OnBase: imported Emergency Contact for UCPath ID ${input.ucpathId}`);
  });
}
