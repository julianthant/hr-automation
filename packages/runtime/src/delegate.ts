import type {
  RegisteredWorkflow,
  Ctx,
  ChildRunResult,
  DelegateOpts,
  DelegateAllOpts,
  DelegateRenderAs,
} from "./kernel/types.js"
import {
  deriveRowArchetype,
  resolveArchetype,
  type RowArchetype,
} from "@hr-automation/domain/row-archetype"
import { ensureDaemonsAndEnqueue } from "./daemon/client.js"
import type { DaemonFlags } from "@hr-automation/contracts/daemon"
import { watchChildRuns, type ChildOutcome } from "./watch-child-runs.js"
import { emitTrackerRow, type StampedData } from "@hr-automation/tracker/jsonl"
import { buildPendingTrackerData } from "./pending-data.js"
import { errorMessage } from "@hr-automation/domain/errors"
import { log } from "@hr-automation/tracker/log"
import { randomUUID } from "node:crypto"

export type {
  ChildRunResult,
  DelegateOpts,
  DelegateAllOpts,
  DelegateRenderAs,
} from "./kernel/types.js"

interface DelegateCoreArgs<TChildData, TChildSteps extends readonly string[]> {
  parentRunId: string
  trackerDir: string | undefined
  child: RegisteredWorkflow<TChildData, TChildSteps>
  input: TChildData
  renderAs?: DelegateRenderAs
  fireAndForget: boolean
  itemId?: string
  runId?: string
  rootCode?: string
  rootTracePrefix?: string
  parentSignal?: AbortSignal
}

function resolveDelegateArchetype<TData, TSteps extends readonly string[]>(
  child: RegisteredWorkflow<TData, TSteps>,
  input: TData,
  parentRunId: string,
  renderAs?: DelegateRenderAs,
): RowArchetype {
  return deriveRowArchetype(
    resolveArchetype(child.config, input),
    parentRunId,
    renderAs === "operation" ? { member: true } : undefined,
  )
}

import { withOperationMemberRuntimeOptions, withRootRuntimeOptions } from "./delegation-options.js"
export { withRootRuntimeOptions } from "./delegation-options.js"

function emitChildrenSpawned(childWorkflow: string, count: number): void {
  log.step({
    message: `Delegating ${count} ${childWorkflow} child run(s)`,
    event: "delegation:children-spawned",
    category: "delegation",
    occasion: "started",
    childWorkflow,
    count,
  })
}

function preEmitPendingForChild<TChildData, TChildSteps extends readonly string[]>(args: {
  child: RegisteredWorkflow<TChildData, TChildSteps>
  input: TChildData
  parentRunId: string
  itemId: string
  runId: string
  archetype: RowArchetype
  trackerDir: string | undefined
  rootCode?: string
  rootTracePrefix?: string
}): void {
  const data = buildPendingTrackerData({
    workflow: args.child,
    input: args.input,
    parentRunId: args.parentRunId,
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    runId: args.runId,
    ...(args.rootCode ? { rootCode: args.rootCode } : {}),
    ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
  })
  const stamped: StampedData = { ...data, archetype: args.archetype }
  emitTrackerRow(
    {
      workflow: args.child.config.name,
      timestamp: new Date().toISOString(),
      id: args.itemId,
      runId: args.runId,
      parentRunId: args.parentRunId,
      status: "pending",
      data: stamped,
      input: args.input as Record<string, unknown>,
    },
    args.trackerDir,
  )
}

async function runInProcessAndCollectResult<TChildData, TChildSteps extends readonly string[]>(
  args: DelegateCoreArgs<TChildData, TChildSteps> & { itemId: string; runId: string },
): Promise<ChildRunResult<TChildData>> {
  try {
    await args.child.runtime.runWorkflow(args.child, args.input, {
      itemId: args.itemId,
      preAssignedRunId: args.runId,
      trackerDir: args.trackerDir,
      parentRunId: args.parentRunId,
      ...(args.parentSignal ? { parentSignal: args.parentSignal } : {}),
    })
    return {
      workflow: args.child.config.name,
      runId: args.runId,
      itemId: args.itemId,
      status: "done",
    }
  } catch (err) {
    const message = errorMessage(err)
    const cancelled = err instanceof Error && err.name === "CancelledError"
    return {
      workflow: args.child.config.name,
      runId: args.runId,
      itemId: args.itemId,
      status: cancelled ? "cancelled" : "failed",
      error: { message },
    }
  }
}

export async function delegateToImpl<TChildData, TChildSteps extends readonly string[]>(
  args: DelegateCoreArgs<TChildData, TChildSteps>,
): Promise<ChildRunResult<TChildData>> {
  const childInput = withOperationMemberRuntimeOptions(args.input, args.renderAs)
  const childItemId =
    args.itemId
    ?? args.child.config.deriveItemId?.(args.input)
    ?? `delegate-${randomUUID().slice(0, 8)}`
  const childRunId = args.runId ?? randomUUID()
  const archetype = resolveDelegateArchetype(args.child, childInput, args.parentRunId, args.renderAs)
  if (!args.fireAndForget && args.child.runtime.isDaemonCapable(args.child.config.name)) {
    const results = await dispatchToDaemonAndWait({
      parentRunId: args.parentRunId,
      trackerDir: args.trackerDir,
      child: args.child,
      inputs: [childInput],
      renderAs: args.renderAs,
      fireAndForget: false,
      deriveItemId: args.itemId ? () => childItemId : undefined,
      ...(args.rootCode ? { rootCode: args.rootCode } : {}),
      ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
    })
    return results[0]
  }
  preEmitPendingForChild({
    child: args.child,
    input: childInput,
    parentRunId: args.parentRunId,
    itemId: childItemId,
    runId: childRunId,
    archetype,
    trackerDir: args.trackerDir,
    ...(args.rootCode ? { rootCode: args.rootCode } : {}),
    ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
  })
  if (args.fireAndForget) {
    void args.child.runtime.runWorkflow(args.child, childInput, {
      itemId: childItemId,
      preAssignedRunId: childRunId,
      trackerDir: args.trackerDir,
      parentRunId: args.parentRunId,
      ...(args.parentSignal ? { parentSignal: args.parentSignal } : {}),
    }).catch((err) => {
      reportDetachedFailure<TChildData, TChildSteps>(err, args, childItemId, archetype, childRunId)
    })
    return {
      workflow: args.child.config.name,
      runId: childRunId,
      itemId: childItemId,
      status: "pending",
    }
  }
  return runInProcessAndCollectResult({
    ...args,
    input: childInput,
    itemId: childItemId,
    runId: childRunId,
  })
}

function reportDetachedFailure<TChildData, TChildSteps extends readonly string[]>(err: unknown, args: DelegateCoreArgs<TChildData, TChildSteps>, childItemId: string, archetype: RowArchetype, childRunId: string) {
  const message = errorMessage(err)
  log.warn(`[delegateTo] fire-and-forget child '${args.child.config.name}/${childItemId}' crashed: ${message}`)
  try {
    const failedData: StampedData = {
      archetype,
      error: message,
    }
    emitTrackerRow(
      {
        workflow: args.child.config.name,
        timestamp: new Date().toISOString(),
        id: childItemId,
        runId: childRunId,
        parentRunId: args.parentRunId,
        status: "failed",
        data: failedData,
        error: message,
      },
      args.trackerDir
    )
  } catch (emitErr) {
    log.warn(
      `[delegateTo] failed to emit terminal failed row for crashed fire-and-forget child '${args.child.config.name}/${childItemId}': ${errorMessage(emitErr)}`
    )
  }
}

function outcomeToResult<_TChildData>(
  outcome: ChildOutcome,
): ChildRunResult<_TChildData> {
  const result: ChildRunResult<_TChildData> = {
    workflow: outcome.workflow,
    runId: outcome.runId,
    itemId: outcome.itemId,
    status: outcome.status,
  }
  if (outcome.data && Object.keys(outcome.data).length > 0) {
    result.data = outcome.data
  }
  if (outcome.error) {
    result.error = { message: outcome.error }
  }
  return result
}

async function runInProcessPool<TChildData, TChildSteps extends readonly string[]>(args: {
  parentRunId: string
  trackerDir: string | undefined
  child: RegisteredWorkflow<TChildData, TChildSteps>
  inputs: readonly TChildData[]
  renderAs?: DelegateRenderAs
  fireAndForget: boolean
  concurrency?: number
  parentSignal?: AbortSignal
  rootCode?: string
  rootTracePrefix?: string
}): Promise<ChildRunResult<TChildData>[]> {
  const results: ChildRunResult<TChildData>[] = new Array<ChildRunResult<TChildData>>(args.inputs.length)
  const concurrency = Math.max(1, args.concurrency ?? args.inputs.length)
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(concurrency, args.inputs.length) }, async () => {
    while (true) {
      const i = nextIdx++
      if (i >= args.inputs.length) return
      results[i] = await delegateToImpl({
        parentRunId: args.parentRunId,
        trackerDir: args.trackerDir,
        child: args.child,
        input: args.inputs[i],
        renderAs: args.renderAs,
        fireAndForget: args.fireAndForget,
        ...(args.rootCode ? { rootCode: args.rootCode } : {}),
        ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
        ...(args.parentSignal ? { parentSignal: args.parentSignal } : {}),
      })
    }
  })
  await Promise.all(workers)
  return results
}

interface DaemonDispatch<TChildData, TChildSteps extends readonly string[]> {
  parentRunId: string
  trackerDir: string | undefined
  child: RegisteredWorkflow<TChildData, TChildSteps>
  inputs: readonly TChildData[]
  renderAs?: DelegateRenderAs
  fireAndForget: boolean
  deriveItemId?: (input: TChildData) => string
  buildPendingExtras?: (input: TChildData, itemId: string) => Record<string, unknown>
  onPreparedItems?: (items: Array<{ itemId: string; runId: string; input: TChildData }>) => Promise<void> | void
  rootCode?: string
  rootTracePrefix?: string
  daemonFlags?: DaemonFlags
}

async function dispatchToDaemonAndWait<TChildData, TChildSteps extends readonly string[]>(args: DaemonDispatch<TChildData, TChildSteps>): Promise<ChildRunResult<TChildData>[]> {
  if (args.inputs.length === 0) return []
  const queuedInputs = args.inputs.map((input) =>
    withRootRuntimeOptions(withOperationMemberRuntimeOptions(input, args.renderAs), {
      ...(args.rootCode ? { rootCode: args.rootCode } : {}),
      ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
    }),
  )
  const expectedItemIds: string[] = []
  const expectedRunIds: string[] = []
  await ensureDaemonsAndEnqueue(
    args.child,
    queuedInputs,
    args.daemonFlags ?? {},
    {
      trackerDir: args.trackerDir,
      parentRunId: args.parentRunId,
      ...(args.deriveItemId
        ? { deriveItemId: args.deriveItemId }
        : (args.child.config.deriveItemId ? { deriveItemId: args.child.config.deriveItemId } : {})),
      ...(args.onPreparedItems
        ? {
            onPreparedItems: async (prepared) =>
              args.onPreparedItems!(
                prepared.map((p) => ({ itemId: p.itemId, runId: p.runId, input: p.input })),
              ),
          }
        : {}),
      onPreEmitPending: (item, childRunId, parentRunIdFwd, itemId) => {
        expectedItemIds.push(itemId)
        expectedRunIds.push(childRunId)
        emitChildPending(args, item, itemId, childRunId, parentRunIdFwd)
      },
    },
  )
  return collectResults(args, expectedItemIds, expectedRunIds)
}

function emitChildPending<TChildData, TChildSteps extends readonly string[]>(
  args: DaemonDispatch<TChildData, TChildSteps>, item: TChildData, itemId: string, childRunId: string, parentRunIdFwd?: string,
) {
  const archetype = resolveDelegateArchetype(args.child, item, args.parentRunId, args.renderAs)
  const extras = args.buildPendingExtras?.(item, itemId) ?? {}
  const data = buildPendingTrackerData({
    workflow: args.child,
    input: item,
    parentRunId: parentRunIdFwd,
    useInitialTrackerSeed: true,
    nameIdStamp: "always-on-seed",
    extraData: extras,
    runId: childRunId,
    ...(args.rootCode ? { rootCode: args.rootCode } : {}),
    ...(args.rootTracePrefix ? { rootTracePrefix: args.rootTracePrefix } : {}),
  })
  const stamped: StampedData = { ...data, archetype }
  emitTrackerRow(
    {
      workflow: args.child.config.name,
      timestamp: new Date().toISOString(),
      id: itemId,
      runId: childRunId,
      parentRunId: parentRunIdFwd,
      status: "pending",
      data: stamped,
      input: item as Record<string, unknown>,
    },
    args.trackerDir,
  )
}

async function collectResults<TChildData, TChildSteps extends readonly string[]>(args: DaemonDispatch<TChildData, TChildSteps>, expectedItemIds: string[], expectedRunIds: string[]) {
  if (args.fireAndForget) {
    return expectedItemIds.map<ChildRunResult<TChildData>>((itemId, i) => {
      const runId = expectedRunIds[i];
      if (!runId) {
        throw new Error(
          `delegate: fire-and-forget result has no runId for itemId=${itemId} (index ${i}) — invariant violated, expectedItemIds.length=${expectedItemIds.length} but expectedRunIds.length=${expectedRunIds.length}`,
        );
      }
      return {
        workflow: args.child.config.name,
        runId,
        itemId,
        status: "pending",
      };
    })
  }
  const outcomes = await watchChildRuns({
    workflow: args.child.config.name,
    expectedItemIds,
    trackerDir: args.trackerDir,
  })
  const byItem = new Map(outcomes.map((o) => [o.itemId, o]))
  return expectedItemIds.map<ChildRunResult<TChildData>>((itemId, i) => {
    const outcome = byItem.get(itemId)
    if (!outcome) {
      const runId = expectedRunIds[i];
      if (!runId) {
        throw new Error(
          `delegate: no outcome AND no expected runId for itemId=${itemId} (index ${i}) — invariant violated`,
        );
      }
      return {
        workflow: args.child.config.name,
        runId,
        itemId,
        status: "failed",
        error: { message: "watchChildRuns returned no outcome for child" },
      }
    }
    return outcomeToResult<TChildData>(outcome)
  })
}

export async function delegateToAllImpl<TChildData, TChildSteps extends readonly string[]>(args: {
  parentRunId: string
  trackerDir: string | undefined
  child: RegisteredWorkflow<TChildData, TChildSteps>
  inputs: readonly TChildData[]
  renderAs?: DelegateRenderAs
  fireAndForget: boolean
  concurrency?: number
  deriveItemId?: (input: TChildData) => string
  buildPendingExtras?: (input: TChildData, itemId: string) => Record<string, unknown>
  onPreparedItems?: (items: Array<{ itemId: string; runId: string; input: TChildData }>) => Promise<void> | void
  parentSignal?: AbortSignal
  rootCode?: string
  rootTracePrefix?: string
  daemonFlags?: DaemonFlags
}): Promise<ChildRunResult<TChildData>[]> {
  if (args.inputs.length === 0) return []
  if (args.child.runtime.isDaemonCapable(args.child.config.name)) {
    return dispatchToDaemonAndWait(args)
  }
  return runInProcessPool(args)
}

export function buildDelegateApi(parent: {
  runId: string
  trackerDir: string | undefined
  signal?: AbortSignal
  code?: string
  rootTracePrefix?: string
}): Pick<Ctx<readonly string[], unknown>, "delegateTo" | "delegateToAll"> {
  const delegateTo = <TChildData, TChildSteps extends readonly string[]>(
    child: RegisteredWorkflow<TChildData, TChildSteps>,
    input: TChildData,
    opts: DelegateOpts = {},
  ): Promise<ChildRunResult<TChildData>> => {
    emitChildrenSpawned(child.config.name, 1)
    return delegateToImpl({
      parentRunId: parent.runId,
      trackerDir: parent.trackerDir,
      child,
      input,
      renderAs: opts.renderAs,
      fireAndForget: opts.fireAndForget ?? false,
      itemId: opts.itemId,
      runId: opts.runId,
      ...(parent.code ? { rootCode: parent.code } : {}),
      ...(parent.rootTracePrefix ? { rootTracePrefix: parent.rootTracePrefix } : {}),
      ...(parent.signal ? { parentSignal: parent.signal } : {}),
    })
  }
  const delegateToAll = <TChildData, TChildSteps extends readonly string[]>(
    child: RegisteredWorkflow<TChildData, TChildSteps>,
    inputs: readonly TChildData[],
    opts: DelegateAllOpts = {},
  ): Promise<ChildRunResult<TChildData>[]> => {
    if (inputs.length > 0) emitChildrenSpawned(child.config.name, inputs.length)
    return delegateToAllImpl({
      parentRunId: parent.runId,
      trackerDir: parent.trackerDir,
      child,
      inputs,
      renderAs: opts.renderAs,
      fireAndForget: opts.fireAndForget ?? false,
      concurrency: opts.concurrency,
      ...(parent.code ? { rootCode: parent.code } : {}),
      ...(parent.rootTracePrefix ? { rootTracePrefix: parent.rootTracePrefix } : {}),
      ...(parent.signal ? { parentSignal: parent.signal } : {}),
    })
  }
  return { delegateTo, delegateToAll }
}
