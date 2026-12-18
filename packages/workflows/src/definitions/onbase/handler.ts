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
  _resolvePdfPathOverride?: (input: OnbaseInput, trackerDir: string | undefined) => string;
  _pageOverride?: () => Promise<Page>;
}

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
    autofilled = (await lookupEmployeeViaKeyset(page, input.ucpathId)) === "selected";
    await setDocumentName(page, input.documentName);

    if (!autofilled) {
      const fallback = fallbackKeywordValues(input, ctx.data);
      for (const [label, value] of Object.entries(fallback)) {
        if (value && value.trim()) await fillKeyword(page, label, value.trim());
      }
    }

    const values = await readRequiredKeywordValues(page);

    if (autofilled) {
      await assertDisplayedIdentity({
        expected: input.ucpathId,
        context: `OnBase import (page ${input.sourcePage})`,
        mode: "exact",
        extract: async () => values["UCPath ID"] ?? null,
      });
    }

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
