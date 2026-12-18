import type { Page } from "playwright";
import { defineWorkflow } from "../../registration.js";
import { type RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { desktop, prepareFolder } from "@hr-automation/tracker/desktop/workspace";
import { PATHS } from "@hr-automation/services/config";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import {
  loginToSharePoint,
  captureExcelDownload,
} from "./download.js";
import {
  SharePointDownloadInputSchema,
  type SharePointDownloadInput,
} from "./schema.js";

const sharepointDownloadSteps = ["navigate", "download"] as const;

export const SHAREPOINT_DOWNLOAD_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy =
  DEFAULT_WORKFLOW_RUNTIME_POLICY;

let pendingLandingUrl: string | null = null;
export function _setPendingLandingUrl(url: string | null): void {
  pendingLandingUrl = url;
}

let lastDownloadResult: { path: string; filename: string } | null = null;
export function _takeLastDownloadResult(): {
  path: string;
  filename: string;
} | null {
  const result = lastDownloadResult;
  lastDownloadResult = null;
  return result;
}

async function sharepointLogin(
  page: Page,
  instance?: string,
  context?: { abortSignal?: AbortSignal },
): Promise<void> {
  if (!pendingLandingUrl) {
    throw new Error(
      "sharepoint-download: systems[].login called without a pending URL — " +
        "handler.ts must call _setPendingLandingUrl() before runWorkflow",
    );
  }
  await loginToSharePoint(page, pendingLandingUrl, {
    instance,
    abortSignal: context?.abortSignal,
  });
}

export const sharepointDownloadWorkflow: RegisteredWorkflow<
  SharePointDownloadInput,
  typeof sharepointDownloadSteps
> = defineWorkflow({
  name: "sharepoint-download",
  label: "SharePoint Download",
  archetype: "single",
  inputSubject: "selector",
  code: "sp",
  category: "Utils",
  iconName: "Download",
  systems: [
    {
      id: "sharepoint",
      login: sharepointLogin,
      acceptDownloads: true,
    },
  ],
  authSteps: true,
  steps: sharepointDownloadSteps,
  schema: SharePointDownloadInputSchema,
  runtimePolicy: SHAREPOINT_DOWNLOAD_WORKFLOW_RUNTIME_POLICY,
  detailFields: [
    { key: "label", label: "Spreadsheet" },
    { key: "filename", label: "File" },
    { key: "path", label: "Saved to" },
  ],
  getName: (d) => d.label ?? "",
  getId: (d) => d.id ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "roster", value: input.label || input.id }),
  handler: async (ctx, input) => {
    ctx.updateData({
      id: input.id,
      label: input.label,
      ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
    });

    const page = await ctx.page("sharepoint");

    await ctx.step("navigate", async () => {
      const current = page.url();
      if (!current.includes("sharepoint.com") && !current.includes("office.com")) {
        throw new Error(
          "Expected SharePoint/Office URL after login.",
        );
      }
    });

    await ctx.step("download", async () => {
      const outDir = desktop ? prepareFolder("dataRostersDir") : input.outDir ?? PATHS.dataRostersDir;
      const { path: saved, filename } = await captureExcelDownload(page, outDir, {
        filenameBase: input.filenameBase, signal: ctx.signal,
      });
      ctx.updateData({ filename, path: saved });
      lastDownloadResult = { path: saved, filename };
    });
  },
});

export async function runSharePointDownload(
  input: SharePointDownloadInput,
): Promise<void> {
  if (!input.url) throw new Error("A SharePoint URL is required.");
  _setPendingLandingUrl(input.url);
  try {
    await runWorkflow(sharepointDownloadWorkflow, input);
    log.success(`SharePoint download complete (${input.id})`);
  } catch (err) {
    log.error(`SharePoint download failed (${input.id}): ${errorMessage(err)}`);
    throw err;
  } finally {
    _setPendingLandingUrl(null);
  }
}
