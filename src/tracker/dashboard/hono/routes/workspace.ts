import { createHmac, timingSafeEqual } from "node:crypto";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Hono } from "hono";
import { z } from "zod";
import { saveOutput } from "../../../../desktop/output.js";
import { changeWorkspace, desktop, prepareFolder, unavailable, workbookConflict } from "../../../../desktop/workspace.js";
import type { OperatorSettingsOverride } from "../../../../domain/settings/types.js";
import { getSharePointDownloadStatus } from "../../../../workflows/sharepoint-download/index.js";
import { readOperatorSettingsOverride } from "../../../settings/store.js";
import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

const key = desktop && process.env.HRAUTO_PICKER_KEY;
if (desktop) delete process.env.HRAUTO_PICKER_KEY;
export const nativeWorkspace = Boolean(key);

function sign(command: string, path: string) {
  if (!key) throw new Error("Use the Windows app to select a folder.");
  return createHmac("sha256", Buffer.from(key, "base64")).update(command + "|" + path).digest("base64");
}

export function busy(deps: DashboardHonoDeps) {
  if (!desktop) return false;
  if (getSharePointDownloadStatus().inFlight) return true;
  return Boolean(deps.stateDb.prepare(
    "SELECT 1 FROM tasks WHERE control_state NOT IN ('done','failed','cancelled','blocked') LIMIT 1",
  ).get() || deps.stateDb.prepare(
    "SELECT 1 FROM runs WHERE latest_status IN ('running','pending') LIMIT 1",
  ).get());
}

export const busyMessage = "Finish or cancel queued and running work before changing folders.";

export function checkUpdate(deps: DashboardHonoDeps, next: OperatorSettingsOverride, proof?: string) {
  if (!desktop) return;
  const current = readOperatorSettingsOverride(deps.repoRoot)?.paths ?? {};
  const { workspaceDir, ...other } = next.paths ?? current;
  const { workspaceDir: previous, ...saved } = current;
  if (!isDeepStrictEqual(saved, other)) return "Manage explicit file overrides in the desktop profile.";
  if (workspaceDir === previous) {
    if (Object.keys(current).length) next.paths = current;
    return;
  }
  if (!workspaceDir || !proof || !key) return "Choose a folder in the Windows app.";
  const expected = Buffer.from(sign("choose", workspaceDir));
  const received = Buffer.from(proof);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return "Choose the folder again.";
  if (busy(deps)) return busyMessage;
  try {
    next.paths = changeWorkspace(desktop, current, workspaceDir);
  } catch (error) {
    return error instanceof Error && error.message === workbookConflict ? workbookConflict : unavailable;
  }
}

const command = z.union([
  z.strictObject({ action: z.literal("open") }),
  z.strictObject({
    action: z.literal("export"),
    filename: z.string().regex(/^[a-z0-9_-]{1,160}(?:-logs\.txt|\.json)$/i),
    content: z.string().min(1),
  }),
]);

export function registerWorkspaceRoute(app: Hono) {
  app.post("/api/workspace", async c => {
    if (!desktop) return jsonResponse({ ok: false }, 404);
    const input = await readJsonRequest(c.req.raw, 16 * 1024 * 1024);
    const parsed = command.safeParse(input.ok && input.body);
    if (!parsed.success) return jsonResponse({ ok: false, error: "Invalid workspace request." }, 400);
    const request = parsed.data;
    try {
      const dir = prepareFolder(request.action === "export" ? "downloadsDir" : undefined);
      const filename = request.action === "export" ? basename(saveOutput(join(dir, request.filename), request.content, true)) : undefined;
      const ticket = key ? "open|" + sign("open", dir) + "|" + dir : undefined;
      return jsonResponse({ ok: true, ticket, filename });
    } catch {
      return jsonResponse({ ok: false, error: unavailable }, 400);
    }
  });
}
