import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod/v4";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { readEntriesForRetryItem } from "@hr-automation/runtime/find-input";
import { taskBrowserMode } from "@hr-automation/runtime/worker-browser-mode";
import { splitPrefilled } from "@hr-automation/runtime/kernel/workflow";
import { isDashboardInputRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";
import type { RunSource, RunTarget } from "@hr-automation/contracts/run-launch";
import { byTimestampAsc } from "@hr-automation/tracker/jsonl";
import { readOcrPrepareInput } from "@hr-automation/tracker/state/ocr-prepare-input-store";
import { OcrPrepareInputSchema } from "./ocr/prepare-contract.js";

const key = randomBytes(32);
export function fingerprint(value: unknown): string {
  return createHmac("sha256", key).update(JSON.stringify(value)).digest("hex");
}

const terminal = new Set(["done", "cancelled", "failed"]);

export function checkAvailable(dir: string, workflow: string, ids: string[]) {
  const check = openControlDb({ trackerDir: dir }).db.prepare(`
    SELECT control_state AS state FROM tasks
    WHERE workflow = ? AND item_id = ? AND control_state NOT IN ('done','failed','cancelled')
    LIMIT 1`);
  for (const id of ids) {
    const busy = check.get(workflow, id) as { state: string } | undefined;
    if (busy) throw new Error(`This item is ${busy.state}. Resolve the existing run before starting another.`);
  }
}

// Tracker events describe outcomes only. The exact attempt owns the executable input.
export function readRunSource(dir: string, target: RunTarget) {
  const { workflow, id, runId } = target;
  const control = openControlDb({ trackerDir: dir });
  const { db } = control;
  if (db.prepare("SELECT 1 FROM deletion_tombstones WHERE workflow=? AND item_id=? AND run_id=?")
    .get(workflow, id, runId)) throw new Error("The earlier run was deleted.");
  const { scoped } = readEntriesForRetryItem(workflow, id, runId, dir);
  const last = scoped.sort(byTimestampAsc).at(-1);
  if (!last || last.data?.displayOnly === "true") throw new Error("The earlier run is unavailable.");
  checkAvailable(dir, workflow, [id]);
  const attempt = db.prepare(`
    SELECT t.original_input_json AS json, t.parent_task_id AS parentTask,
           t.parent_run_id AS parent, t.source, t.updated_at AS updated,
           a.control_state AS state, a.updated_at AS changed
    FROM task_attempts a JOIN tasks t ON t.id=a.task_id
    WHERE a.run_id=? AND t.workflow=? AND t.item_id=?`).get(runId, workflow, id) as
    { json: string | null; parentTask: string | null; parent: string | null;
      state: string; source: string; updated: string; changed: string } | undefined;
  const status = attempt?.state ?? last.status;
  if (!terminal.has(status)) throw new Error("Only finished, failed or cancelled runs can be rerun.");

  let input: Record<string, unknown>;
  if (workflow === "ocr") {
    const stored = OcrPrepareInputSchema.safeParse(readOcrPrepareInput(control, { sessionId: id, runId }));
    if (!stored.success || stored.data.sessionId !== id || !existsSync(stored.data.pdfPath)) {
      throw new Error("The original PDF or its preparation settings are unavailable. Upload the PDF again.");
    }
    input = stored.data;
  } else {
    if (!attempt?.json) throw new Error("The original input is unavailable. Start a new run.");
    input = z.record(z.string(), z.unknown()).parse(JSON.parse(attempt.json));
  }
  const { runtimeOptions } = splitPrefilled(input);
  const configurable = isDashboardInputRunWorkflow(workflow) && attempt?.source === "daemon" &&
    !attempt.parentTask && (!attempt.parent || runtimeOptions?.rowShape === "operation-member");
  const outcomes: Record<string, string> = {};
  for (const row of scoped) {
    if (!row.step) continue;
    const step = row.step.split(":failed:")[0];
    if (row.status === "running") outcomes[step] = status === "done" ? "Completed" : "Reached";
    else if (row.status === "skipped") outcomes[step] = "Skipped";
    else if (row.status === "failed") outcomes[step] = "Failed";
    else if (row.status === "done") outcomes[step] = "Completed";
  }

  // Never serialize the full input, prefilled data, paths, DOB or national ID.
  const fields = { emplId: "Employee ID", email: "Email", docId: "Document ID", name: "Name",
    firstName: "First name", lastName: "Last name", effectiveDate: "Effective date",
    positionNumber: "Position", mode: "Mode", crmCheck: "CRM check", pdfOriginalName: "PDF", formType: "Form" };
  const values = Object.entries(fields).flatMap(([field, label]) => {
    const value = input[field];
    return typeof value === "string" || typeof value === "boolean" ? [{ label, value: String(value) }] : [];
  });
  const source: RunSource = {
    version: fingerprint([target, attempt, last.timestamp, input, outcomes]),
    status, configurable, outcomes, values, browserMode: taskBrowserMode(input), dryRun: input.dryRun === true,
    preset: runtimeOptions?.preset ?? "full",
  };
  return { source, input, parentRunId: attempt?.parent ?? undefined };
}
