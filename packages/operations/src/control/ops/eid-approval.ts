import { enqueueFromHttp } from "../../dispatch.js";
import { isUcpathEmployeeId, normalizeEid } from "@hr-automation/domain/identity/eid";
import { findEntryInput } from "./retry.js";
import { emitInheritedRow, PriorTrackerRowNotFoundError } from "@hr-automation/tracker/emit-inherited";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";

export const EID_APPROVAL_WORKFLOWS = new Set<string>(["separations", "onboarding"]);

export interface ApproveEidRequest {
  workflow: string;
  id: string;
  runId?: string;
  eid: string;
  date?: string;
}

export interface DismissEidRequest {
  workflow: string;
  id: string;
  runId?: string;
  date?: string;
}

export interface EidApprovalResult {
  ok: boolean;
  error?: string;
}

export function buildApproveEidHandler(dir: string) {
  return async (req: ApproveEidRequest): Promise<EidApprovalResult> => {
    if (!EID_APPROVAL_WORKFLOWS.has(req.workflow)) {
      return { ok: false, error: `approve-eid: unsupported workflow "${req.workflow}"` };
    }
    const eid = normalizeEid(req.eid ?? "");
    if (!isUcpathEmployeeId(eid)) {
      return { ok: false, error: `approve-eid: "${req.eid}" is not a valid 8-digit UCPath EID` };
    }
    if (!req.id) return { ok: false, error: "approve-eid: id is required" };

    const lookup = findEntryInput(req.workflow, req.id, req.runId, dir, req.date);
    if ("error" in lookup) return { ok: false, error: lookup.error };

    const input = { ...lookup.input, prefilledData: { eidApproved: eid } };
    const result = await enqueueFromHttp(req.workflow, [input], { trackerDir: dir });
    if (!result.ok) return { ok: false, error: result.error ?? "approve-eid: enqueue failed" };

    log.step(
      `[approve-eid] re-queued ${req.workflow} item id=${req.id} with operator-approved EID ${eid}`,
    );
    return { ok: true };
  };
}

export interface NotThisPersonRequest {
  workflow: string;
  id: string;
  runId?: string;
  eid: string;
  date?: string;
}

export const NOT_THIS_PERSON_WORKFLOWS = new Set<string>(["onboarding"]);

export function mergeNotMatchEids(prior: unknown, eid: string): string {
  const priorList = typeof prior === "string" ? prior : "";
  return Array.from(new Set([...priorList.split(/[\s,;]+/).filter(Boolean), eid])).join(",");
}

export function buildNotThisPersonHandler(dir: string) {
  return async (req: NotThisPersonRequest): Promise<EidApprovalResult> => {
    if (!NOT_THIS_PERSON_WORKFLOWS.has(req.workflow)) {
      return { ok: false, error: `not-this-person: unsupported workflow "${req.workflow}"` };
    }
    const eid = normalizeEid(req.eid ?? "");
    if (!isUcpathEmployeeId(eid)) {
      return { ok: false, error: `not-this-person: "${req.eid}" is not a valid 8-digit UCPath EID` };
    }
    if (!req.id) return { ok: false, error: "not-this-person: id is required" };
    const lookup = findEntryInput(req.workflow, req.id, req.runId, dir, req.date);
    if ("error" in lookup) return { ok: false, error: lookup.error };
    const prior: Record<string, unknown> = lookup.input;
    const priorPrefilled = (prior.prefilledData && typeof prior.prefilledData === "object")
      ? (prior.prefilledData as Record<string, unknown>)
      : {};
    const merged = mergeNotMatchEids(priorPrefilled.notMatchEids, eid);
    const input = { ...prior, prefilledData: { ...priorPrefilled, notMatchEids: merged } };
    const result = await enqueueFromHttp(req.workflow, [input], { trackerDir: dir });
    if (!result.ok) return { ok: false, error: result.error ?? "not-this-person: enqueue failed" };
    try {
      emitInheritedRow({
        workflow: req.workflow,
        trackerDir: dir,
        id: req.id,
        runId: req.runId,
        status: "done",
        data: {
          eidApproval: "dismissed",
          status: "EID Approval Dismissed",
          notMatchEids: merged,
        },
      });
    } catch (err) {
      if (!(err instanceof PriorTrackerRowNotFoundError)) throw err;
    }
    log.step(
      `[not-this-person] ${req.workflow} item id=${req.id}: EID ${eid} reviewed as NOT this person — ` +
      `re-queued as a new hire with notMatchEids=${merged}`,
    );
    return { ok: true };
  };
}

export function buildDismissEidHandler(dir: string) {
  return (req: DismissEidRequest): Promise<EidApprovalResult> => {
    if (!EID_APPROVAL_WORKFLOWS.has(req.workflow)) {
      return Promise.resolve({ ok: false, error: `dismiss-eid: unsupported workflow "${req.workflow}"` });
    }
    if (!req.id) return Promise.resolve({ ok: false, error: "dismiss-eid: id is required" });
    try {
      emitInheritedRow({
        workflow: req.workflow,
        trackerDir: dir,
        id: req.id,
        runId: req.runId,
        status: "done",
        data: {
          eidApproval: "dismissed",
          status: "EID Approval Dismissed",
        },
      });
      log.step(`[dismiss-eid] dismissed EID-approval review for ${req.workflow} item id=${req.id}`);
      return Promise.resolve({ ok: true });
    } catch (err) {
      if (err instanceof PriorTrackerRowNotFoundError) {
        return Promise.resolve({ ok: false, error: errorMessage(err) });
      }
      throw err;
    }
  };
}
