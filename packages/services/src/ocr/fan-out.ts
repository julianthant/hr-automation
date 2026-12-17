import type { DaemonFlags } from "@hr-automation/contracts/daemon";
import type { ChildRunResult, RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";
import type { ChildOutcome, WatchChildRunsOpts } from "@hr-automation/runtime/watch-child-runs";
import { isChildWatchError, watchChildRuns as realWatchChildRuns } from "@hr-automation/runtime/watch-child-runs";
import { isOcrPrepareAbortRequested, isOperatorDiscardAbortError } from "./prepare-abort.js";
import {
  openTaskStore,
  cancelQueuedChildTasksForParentRun,
} from "@hr-automation/tracker/tasks/store";

let delegateModulePromise: Promise<typeof import("@hr-automation/runtime/delegate")> | undefined;
function loadDelegateModule(): Promise<typeof import("@hr-automation/runtime/delegate")> {
  delegateModulePromise ??= import("@hr-automation/runtime/delegate");
  return delegateModulePromise;
}

export interface FanOutChild<TInput> {
  input: TInput;
  itemId: string;
}

export interface FanOutAndWatchArgs<TInput> {
  sessionId: string;
  runId: string;
  parentRunId: string;
  trackerDir: string | undefined;
  date: string;
  child: RegisteredWorkflow<unknown, readonly string[]>;
  watchWorkflow?: string;
  children: ReadonlyArray<FanOutChild<TInput>>;
  timeoutMs: number;
  rootTracePrefix?: string;
  daemonFlags?: DaemonFlags;
  buildPendingExtras?: (input: TInput, itemId: string) => Record<string, unknown>;
  onPreparedItems?: (items: Array<{ itemId: string; runId: string }>) => Promise<void> | void;
  onDispatched?: (results: ReadonlyArray<{ itemId: string; runId: string }>) => void;
  onProgress?: (outcome: ChildOutcome, remaining: number) => void;
  shouldAbort?: () => boolean;
  dispatch?: (children: ReadonlyArray<FanOutChild<TInput>>) => Promise<void>;
  watch?: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
}

export interface FanOutResult {
  outcomes: ChildOutcome[];
  byItemId: Map<string, ChildOutcome>;
  missingItemIds: string[];
}

async function dispatchChildren<TInput>(args: FanOutAndWatchArgs<TInput>) {
  const { child, children, parentRunId, trackerDir, rootTracePrefix, daemonFlags, buildPendingExtras, onPreparedItems } = args;
  if (args.dispatch) {
    await args.dispatch(children);
  } else {
    const { delegateToAllImpl } = await loadDelegateModule();
    const itemIdsByInputJson = new Map<string, string[]>();
    for (const child of children) {
      const key = JSON.stringify(child.input);
      const queue = itemIdsByInputJson.get(key);
      if (queue) queue.push(child.itemId);
      else itemIdsByInputJson.set(key, [child.itemId]);
    }
    const dispatchResults: ChildRunResult<TInput>[] = await delegateToAllImpl<TInput, readonly string[]>({
      parentRunId,
      trackerDir,
      child: child as RegisteredWorkflow<TInput, readonly string[]>,
      inputs: children.map((c) => c.input),
      fireAndForget: true,
      ...(rootTracePrefix ? { rootTracePrefix } : {}),
      ...(daemonFlags ? { daemonFlags } : {}),
      ...(buildPendingExtras ? { buildPendingExtras } : {}),
      ...(onPreparedItems ? { onPreparedItems: (items) => onPreparedItems(items) } : {}),
      deriveItemId: (input: TInput) => {
        const itemId = itemIdsByInputJson.get(JSON.stringify(input))?.shift();
        if (!itemId) throw new Error("fanOutAndWatch: dispatched input did not match the FIFO child manifest");
        return itemId;
      },
    });
    args.onDispatched?.(dispatchResults.map((r) => ({ itemId: r.itemId, runId: r.runId })));
  }

}

export async function fanOutAndWatch<TInput>(
  args: FanOutAndWatchArgs<TInput>,
): Promise<FanOutResult> {
  const {
    sessionId,
    runId,
    parentRunId,
    trackerDir,
    date,
    child,
    children,
    timeoutMs,
    onProgress,
  } = args;
  const watchWorkflow = args.watchWorkflow ?? child.config.name;
  const shouldAbort = args.shouldAbort ?? (() => isOcrPrepareAbortRequested(sessionId, runId));
  const watch = args.watch ?? realWatchChildRuns;
  const expectedItemIds = children.map((c) => c.itemId);

  await dispatchChildren(args);

  let outcomes: ChildOutcome[];
  try {
    outcomes = await watch({
      workflow: watchWorkflow,
      expectedItemIds,
      trackerDir,
      date,
      timeoutMs,
      shouldAbort,
      ...(onProgress ? { onProgress } : {}),
    });
  } catch (err) {
    if (isOperatorDiscardAbortError(err) || (isChildWatchError(err) && err.kind === "cancelled")) {
      cancelQueuedChildTasksForParentRun(openTaskStore(trackerDir), { parentRunId });
    }
    throw err;
  }

  const byItemId = new Map(outcomes.map((o) => [o.itemId, o]));
  const missingItemIds = expectedItemIds.filter((id) => !byItemId.has(id));
  return { outcomes, byItemId, missingItemIds };
}
