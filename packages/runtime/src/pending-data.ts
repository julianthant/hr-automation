import type { RegisteredWorkflow } from "./kernel/types.js";
import { buildInitialTrackerData } from "./kernel/workflow-tracker-data.js";
import { deriveRowArchetype, resolveArchetype, type RowArchetype } from "@hr-automation/domain/row-archetype";
import { resolveQueueRowKindFromValue } from "@hr-automation/domain/queue-row-kind";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { operatorSubjectData } from "@hr-automation/domain/operator-subject";
import { rootQueueTitleData } from "@hr-automation/domain/queue-title";
import type { StampedData } from "@hr-automation/tracker/jsonl";

export type NameIdStamp = "omit" | "if-truthy-on-merged" | "always-on-seed";

export interface BuildPendingTrackerDataOpts<TInput> {
  workflow: RegisteredWorkflow<TInput, readonly string[]>;
  input: TInput;
  parentRunId?: string;
  parentSubject?: string;
  extraData?: Record<string, unknown>;
  baseData?: Record<string, string>;
  useInitialTrackerSeed?: boolean;
  precomputedSeed?: Record<string, string>;
  nameIdStamp?: NameIdStamp;
  rowArchetype?: RowArchetype;
  runId?: string;
  rootCode?: string;
  at?: Date;
  traceId?: string;
  rootTracePrefix?: string;
}

function stringifyExtra(extra: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
      out[key] = String(value);
    } else {
      try {
        out[key] = JSON.stringify(value) ?? "[unserializable value]";
      } catch {
        out[key] = "[unserializable value]";
      }
    }
  }
  return out;
}

export function buildPendingTrackerData<TInput>(
  opts: BuildPendingTrackerDataOpts<TInput>,
): StampedData {
  const wf = opts.workflow;
  const data: Record<string, string> = {};
  if (opts.baseData) {
    Object.assign(data, opts.baseData);
  }
  if (opts.useInitialTrackerSeed) {
    Object.assign(data, opts.precomputedSeed ?? buildInitialTrackerData(wf, opts.input));
  }
  if (opts.extraData) {
    Object.assign(data, stringifyExtra(opts.extraData));
  }
  const stamp = opts.nameIdStamp ?? (opts.useInitialTrackerSeed ? "if-truthy-on-merged" : "omit");
  if (stamp === "always-on-seed") {
    const seed = { ...data };
    data.__name = wf.config.getName?.(seed) ?? "";
    data.__id = wf.config.getId?.(seed) ?? "";
  } else if (stamp === "if-truthy-on-merged") {
    const name = wf.config.getName?.(data);
    if (name) data.__name = name;
    const id = wf.config.getId?.(data);
    if (id) data.__id = id;
  }
  if (!opts.useInitialTrackerSeed) {
    const subject = wf.config.operatorSubject?.(opts.input);
    Object.assign(data, operatorSubjectData(subject));
  }
  if (opts.parentSubject) {
    Object.assign(data, rootQueueTitleData(opts.parentSubject));
  }
  data.archetype = opts.rowArchetype ?? deriveRowArchetype(
    resolveArchetype(wf.config, opts.input),
    opts.parentRunId,
  );
  data.queueRowKind = resolveQueueRowKindFromValue(wf.queueRowKind, opts.input, wf.config.name);
  if (opts.traceId) {
    data.__traceId = opts.traceId;
  } else if (opts.runId) {
    data.__traceId = buildTraceId({
      code: opts.rootCode ?? wf.code,
      runId: opts.runId,
      at: opts.at ?? new Date(),
      ...(opts.rootTracePrefix ? { rootPrefix: opts.rootTracePrefix } : {}),
    });
  }
  return data as StampedData;
}
