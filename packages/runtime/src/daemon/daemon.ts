import { parkWorker } from './idle-wait.js'
import { workerBrowserMode } from '../worker-browser-mode.js'
import { hostname } from 'node:os'
import { existsSync } from 'node:fs'
import type { RegisteredWorkflow } from '../kernel/types.js'
import type { Session, LaunchSession } from '../kernel/session.js'
import { withBatchLifecycle } from '../kernel/batch-lifecycle.js'
import { log, enterDaemonLogContext } from '@hr-automation/tracker/log'
import { numEnv } from '@hr-automation/platform/env'
import {
  lockfilePath,
  randomInstanceId,
  writeLockfile,
  ensureDaemonsDir,
  scanAliveDaemonInstanceNames,
} from './registry.js'
import { claimNextItem } from './queue.js'
import type { DaemonLockfile, QueueItem } from '@hr-automation/contracts/daemon'
import {
  emitDaemonPhase,
  emitIdleSignal,
  generateInstanceName,
} from '@hr-automation/tracker/session-events'
import { isIdleRefreshSystem } from '@hr-automation/domain/idle-refresh'
import { screenshotsDir } from '@hr-automation/tracker/paths'
import { openControlDb } from '../control-db.js'
import { createTaskStore } from '../task-store/index.js'
import { createWorkerStore } from './worker-store.js'
import { startDaemonHttpServer } from './http.js'
import { runKeepaliveTick } from './keepalive.js'
import type { DaemonPhase, DaemonState } from './daemon-types.js'
import { daemonInFlight } from './daemon-types.js'
export type { DaemonPhase } from './daemon-types.js'
import { runRegistry } from '../run-registry.js'
import {
  createAbortLaunchAndKillSession,
  installDaemonSignalHandlers,
  runDaemonShutdownCleanup,
} from './shutdown.js'
import {
  createEmitWorkerHeartbeat,
  createHandleWorkerCommand,
  createPollWorkerCommands,
  createRecoverClaimsFromDeadOrStaleWorkers,
  createRegisterBrowserProcesses,
  startWorkerTickInterval,
} from './worker-commands.js'
import { createDaemonItemAuthTimingResolver } from './auth-timing.js'
import {
  OperatorSettingsFaultError,
  readOperatorSettingsFileState,
} from '@hr-automation/tracker/settings/store'
import { processClaim } from './process-claim.js'
import type { BatchLifecycleCtx } from '../kernel/batch-lifecycle.js'

export interface DaemonOpts {
  trackerDir?: string
  repoRoot?: string
  sessionLaunchFn?: LaunchSession
  idleTimeoutMs?: number
  lockHealIntervalMs?: number
  heartbeatIntervalMs?: number
  commandPollIntervalMs?: number
  idleRepollMs?: number
}

const DEFAULT_IDLE_MS = numEnv('HRAUTO_DAEMON_IDLE_MS', 15 * 60 * 1000)
const DEFAULT_LOCK_HEAL_MS = 10_000

const DEFAULT_IDLE_REPOLL_MS = numEnv('HRAUTO_DAEMON_IDLE_REPOLL_MS', 30_000)

const CLAIM_ERROR_RETRY_MS = 2_000

const CLAIM_ERROR = Symbol('claim-error')

function createWorker<TData, TSteps extends readonly string[]>(wf: RegisteredWorkflow<TData, TSteps>, opts: DaemonOpts) {
  const trackerDir = opts.trackerDir ?? process.env.HRAUTO_TRACKER_DIR
  const settingsRoot = opts.repoRoot ?? process.cwd()
  const initialSettingsState = readOperatorSettingsFileState(settingsRoot)
  if (initialSettingsState.state === 'fault') {
    throw new OperatorSettingsFaultError(
      `Daemon ${wf.config.name} refused to start: ${initialSettingsState.error}`,
    )
  }
  const launchFn = opts.sessionLaunchFn ?? wf.runtime.launch
  const idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_MS
  const idleRepollMs = opts.idleRepollMs ?? DEFAULT_IDLE_REPOLL_MS
  ensureDaemonsDir(trackerDir)
  const instanceId = randomInstanceId(wf.config.name)
  enterDaemonLogContext(wf.config.name, instanceId, trackerDir)
  const state = initialState()
  const setPhase = (next: DaemonPhase): void => {
    if (state.phase === next) return
    const prev = state.phase
    state.phase = next
    log.step(`[Daemon ${wf.config.name}/${instanceId}] phase: ${prev} → ${next}`)
    if (state.workflowInstanceForCleanup && (next === 'idle' || next === 'keepalive')) {
      emitDaemonPhase(state.workflowInstanceForCleanup, next, trackerDir)
    }
  }
  const abortLaunchAndKillSession = createAbortLaunchAndKillSession(wf, instanceId, state)
  const requestCancel = (
    target: { itemId: string; runId: string } | null,
    reason: 'http' | 'worker-command' | 'browser-disconnect',
  ): void => {
    if (!target) return
    if (state.activeRun?.runId !== target.runId) return
    void runRegistry
      .cancel(target.runId, { reason: `daemon_${reason.replace('-', '_')}` })
      .catch((err) => {
        log.warn(
          `[Daemon ${wf.config.name}/${instanceId}] requestCancel failed for runId=${target.runId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        )
      })
  }
  return { wf, instanceId, state, trackerDir, settingsRoot, setPhase, requestCancel, abortLaunchAndKillSession,
    launchFn, idleTimeoutMs, idleRepollMs, opts }
}

function initialState(): DaemonState {
  return {
    wakeResolve: null,
    shutdownResolve: null,
    wakePending: false,
    forceShutdown: false,
    drainOnlyShutdown: false,
    shuttingDown: false,
    reassignInFlight: false,
    activeRun: null,
    queueDepthCache: 0,
    lastActivity: Date.now(),
    phase: 'launching',
    activeSession: null,
    launchAbort: new AbortController(),
    workerStore: null,
    exitError: null,
    workflowInstanceForCleanup: null,
    authCompleted: false,
  }
}

type Worker<TData, TSteps extends readonly string[]> = ReturnType<typeof createWorker<TData, TSteps>>

function listen<TData, TSteps extends readonly string[]>(worker: Worker<TData, TSteps>) {
  const { state, wf, instanceId, requestCancel, abortLaunchAndKillSession } = worker
  const { listenPromise } = startDaemonHttpServer({
    workflowName: wf.config.name,
    instanceId,
    getPhase: () => state.phase,
    getQueueDepthCache: () => state.queueDepthCache,
    getInFlight: () => daemonInFlight(state.activeRun),
    getLastActivity: () => state.lastActivity,
    getShuttingDown: () => state.shuttingDown,
    getActiveSession: () => state.activeSession,
    getWorkerStore: () => state.workerStore,
    setCancelTarget: (target) => {
      requestCancel(target, 'http')
    },
    setForceShutdown: (value) => { state.forceShutdown = value },
    setDrainOnlyShutdown: (value) => { state.drainOnlyShutdown = value },
    setShuttingDown: (value) => { state.shuttingDown = value },
    setReassignInFlight: (value) => { state.reassignInFlight = value },
    resolveWake: () => {
      if (state.wakeResolve) state.wakeResolve()
      else state.wakePending = true
    },
    resolveShutdown: () => { state.shutdownResolve?.() },
    abortLaunchAndKillSession,
  })
  return listenPromise
}

function registerWorker<TData, TSteps extends readonly string[]>(worker: Worker<TData, TSteps>, port: number) {
  const { state, wf, instanceId, trackerDir } = worker
  const reservedInstanceNames = scanAliveDaemonInstanceNames(wf.config.name, trackerDir)
  const instanceName = generateInstanceName(wf.config.name, trackerDir, reservedInstanceNames)
  const lock: DaemonLockfile = {
    browserMode: workerBrowserMode(),
    workflow: wf.config.name,
    instanceId,
    pid: process.pid,
    parentPid: process.ppid,
    port,
    instanceName,
    startedAt: new Date().toISOString(),
    hostname: hostname(),
    version: 1,
  }
  const lockPath = lockfilePath(wf.config.name, instanceId, trackerDir)
  writeLockfile(lock, lockPath)
  const controlDb = openControlDb({ trackerDir })
  const taskStore = createTaskStore(controlDb)
  state.workerStore = createWorkerStore(controlDb)
  state.workerStore.registerWorker({
    workerId: instanceId,
    workflow: wf.config.name,
    kind: 'daemon',
    pid: process.pid,
    parentPid: process.ppid,
    hostname: hostname(),
    port,
    instanceId,
    lockfilePath: lockPath,
    phase: state.phase,
    heartbeatTtlMs: 15_000,
  })
  log.step(
    `[Daemon ${wf.config.name}/${instanceId}] listening on 127.0.0.1:${port} (pid=${process.pid})`,
  )
  return { lock, lockPath, taskStore, instanceName }
}

function maintainLock(lock: DaemonLockfile, lockPath: string, state: DaemonState, opts: DaemonOpts) {
  const lockHealInterval = setInterval(() => {
    if (state.shuttingDown) return
    try {
      if (!existsSync(lockPath)) {
        log.warn(
          `[Daemon ${lock.workflow}/${lock.instanceId}] lockfile missing — restoring`,
        )
        writeLockfile(lock, lockPath)
      }
    } catch (err) {
      log.warn(
        `[Daemon ${lock.workflow}/${lock.instanceId}] lockfile heal failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
  }, opts.lockHealIntervalMs ?? DEFAULT_LOCK_HEAL_MS)
  lockHealInterval.unref()
  return lockHealInterval
}

function startCommands<TData, TSteps extends readonly string[]>(workerCtx: Worker<TData, TSteps>, taskStore: ReturnType<typeof createTaskStore>) {
  const { state, wf, instanceId, settingsRoot, opts, abortLaunchAndKillSession } = workerCtx
  const emitWorkerHeartbeat = createEmitWorkerHeartbeat(workerCtx, taskStore)
  emitWorkerHeartbeat()
  const browserRegistrationState = {
    browsersRegistered: false,
    lastRegisteredInFlight: undefined as import('./daemon-types.js').DaemonInFlight | null | undefined,
  }
  const registerBrowserProcesses = createRegisterBrowserProcesses(workerCtx, browserRegistrationState)
  const recoverClaimsFromDeadOrStaleWorkers = createRecoverClaimsFromDeadOrStaleWorkers(workerCtx)
  const workflowMutationsAllowed = (): boolean =>
    readOperatorSettingsFileState(settingsRoot).state !== 'fault'
  const handleCommand = createHandleWorkerCommand(workerCtx)
  const pollWorkerCommands = createPollWorkerCommands(workerCtx, handleCommand)
  const workerTickInterval = startWorkerTickInterval(
    workerCtx,
    emitWorkerHeartbeat,
    pollWorkerCommands,
    opts.commandPollIntervalMs ?? opts.heartbeatIntervalMs ?? 5_000,
  )
  const { onSigint, onSigterm, onSighup } = installDaemonSignalHandlers(
    wf,
    instanceId,
    state,
    abortLaunchAndKillSession,
  )
  return { ...workerCtx, taskStore, emitWorkerHeartbeat, registerBrowserProcesses, recoverClaimsFromDeadOrStaleWorkers,
    workflowMutationsAllowed, pollWorkerCommands, workerTickInterval, onSigint, onSigterm, onSighup }
}

type RunningWorker<TData, TSteps extends readonly string[]> = ReturnType<typeof startCommands<TData, TSteps>>

export async function runWorkflowDaemon<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  opts: DaemonOpts = {},
): Promise<void> {
  const worker = createWorker(wf, opts)
  const { state, trackerDir } = worker
  const httpHandle = await listen(worker)
  let registration
  let commands
  try {
    registration = registerWorker(worker, httpHandle.port)
    commands = startCommands(worker, registration.taskStore)
  } catch (err) {
    await httpHandle.stop().catch(e => log.warn('Daemon listener cleanup failed: ' + String(e)))
    throw err
  }
  const { lock, lockPath, instanceName } = registration
  const lockHealInterval = maintainLock(lock, lockPath, state, opts)
  try {
    await withBatchLifecycle(
      {
        workflow: wf.config.name,
        wf,
        archetype: wf.archetype,
        systems: wf.config.systems,
        perItem: [],
        trackerDir,
        ownSigint: false,
        preAssignedInstance: instanceName,
      },
      batch => runSession(commands, batch),
    )
  } catch (err) {
    state.exitError = err
    throw err
  } finally {
    await runDaemonShutdownCleanup({ ...commands, lockPath, lockHealInterval, httpHandle })
  }
}

async function authenticate<TData, TSteps extends readonly string[]>(worker: RunningWorker<TData, TSteps>, batch: BatchLifecycleCtx) {
  const { state, setPhase, wf, trackerDir, instanceId, launchFn, registerBrowserProcesses } = worker
  const { instance, makeObserver } = batch
  state.workflowInstanceForCleanup = instance
  const { observer, getAuthTimings } = makeObserver('1')
  setPhase('authenticating')
  let session: Session | undefined
  try {
    session = await launchFn(wf.config.systems, {
      observer,
      abortSignal: state.launchAbort.signal,
      ...(trackerDir ? { screenshotDir: screenshotsDir(trackerDir) } : {}),
      onReady: (readySession) => {
        state.activeSession = readySession
        registerBrowserProcesses()
      },
    })
    state.activeSession = session
    registerBrowserProcesses()
    for (const sys of wf.config.systems) {
      await session.page(sys.id)
    }
    for (const sys of wf.config.systems) {
      if (isIdleRefreshSystem(sys.id)) emitIdleSignal(instance, trackerDir, sys.id, 'touch')
    }
    state.authCompleted = true
  } catch (e) {
    const failedSession = session ?? state.activeSession
    if (failedSession) {
      try {
        await failedSession.close()
      } catch (closeErr) {
        log.warn(
          `[Daemon ${wf.config.name}/${instanceId}] auth-failure session teardown also failed: ${
            closeErr instanceof Error ? closeErr.message : String(closeErr)
          }`,
        )
      }
    }
    state.activeSession = null
    if (state.shuttingDown && state.launchAbort.signal.aborted) {
      log.warn(
        `[Daemon ${wf.config.name}/${instanceId}] auth/launch aborted by shutdown`,
      )
      state.activeSession = null
      return
    }
    const summary = e instanceof Error ? (e.message ?? String(e)) : String(e)
    log.error(
      `[Daemon ${wf.config.name}/${instanceId}] auth/launch failed during phase='${state.phase}' — ${summary}`,
    )
    throw e
  }
  if (!session) throw new Error(`[Daemon ${instanceId}] session launch returned no session`)
  return { session, getAuthTimings }
}

async function runSession<TData, TSteps extends readonly string[]>(worker: RunningWorker<TData, TSteps>, batch: BatchLifecycleCtx) {
  const { state, wf, instanceId, requestCancel, setPhase, workflowMutationsAllowed, recoverClaimsFromDeadOrStaleWorkers } = worker
  const ready = await authenticate(worker, batch)
  if (!ready) return
  const { session, getAuthTimings } = ready
  const itemAuthTimingResolver = createDaemonItemAuthTimingResolver(
    getAuthTimings,
    wf.config.authSteps !== false,
    wf.config.systems,
  )
  const unsubscribeDisconnect = session.onBrowserDisconnect((systemId) => {
    if (state.shuttingDown) return
    log.warn(
      `[Daemon ${wf.config.name}/${instanceId}] browser disconnected (${systemId}); shutting down`,
    )
    state.shuttingDown = true
    if (state.activeRun) {
      requestCancel(
        {
          itemId: state.activeRun.itemId,
          runId: state.activeRun.runId,
        },
        'browser-disconnect',
      )
    }
    state.shutdownResolve?.()
    state.wakeResolve?.()
  })
  try {
    const recovered = workflowMutationsAllowed()
      ? await recoverClaimsFromDeadOrStaleWorkers()
      : 0
    if (recovered > 0) {
      log.step(`[Daemon ${instanceId}] recovered ${recovered} orphan claim(s)`)
    }
    await claimLoop(worker, session, batch, itemAuthTimingResolver)
  } finally {
    setPhase('draining')
    unsubscribeDisconnect()
    try {
      await session.close()
    } catch { log.debug("Session close failed") }
    state.activeSession = null
  }
}

async function claimLoop<TData, TSteps extends readonly string[]>(
  worker: RunningWorker<TData, TSteps>, session: Session, batch: BatchLifecycleCtx,
  itemAuthTimingResolver: ReturnType<typeof createDaemonItemAuthTimingResolver>,
) {
  const { wf, state, instanceId, trackerDir, setPhase, taskStore, emitWorkerHeartbeat, pollWorkerCommands, settingsRoot } = worker
  let lastIdleKeepaliveAt = Date.now()
  let configurationFaultActive = false
  setPhase('idle')
  emitWorkerHeartbeat()
  while (!state.shuttingDown) {
    await pollWorkerCommands()
    state.queueDepthCache = taskStore.countQueued(wf.config.name)
    const settingsState = readOperatorSettingsFileState(settingsRoot)
    if (settingsState.state === 'fault' && !configurationFaultActive) {
      log.error(
        `[Daemon ${instanceId}] configuration fault; leaving queued work unclaimed — ${settingsState.error}`,
      )
      configurationFaultActive = true
    } else if (settingsState.state !== 'fault' && configurationFaultActive) {
      log.step(`[Daemon ${instanceId}] operator settings repaired; queue claims resumed`)
      configurationFaultActive = false
    }
    const claimed: QueueItem | null | typeof CLAIM_ERROR = state.shuttingDown || configurationFaultActive
      ? null
      : await claimNextItem(
          wf.config.name,
          instanceId,
          trackerDir,
        ).catch((e) => {
          log.error(
            `[Daemon ${instanceId}] claim error (queue may have work stuck unclaimed — NOT a genuinely empty queue): ${e instanceof Error ? e.message : String(e)}`,
          )
          return CLAIM_ERROR
        })
    if (claimed === CLAIM_ERROR) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, CLAIM_ERROR_RETRY_MS).unref()
      })
      continue
    }
    const item = claimed
    if (item) {
      lastIdleKeepaliveAt = await processClaim({ ...worker, session, batch, itemAuthTimingResolver }, item)
      continue
    }
    lastIdleKeepaliveAt = await waitForWork(worker, session, lastIdleKeepaliveAt)
  }
}

async function waitForWork<TData, TSteps extends readonly string[]>(worker: RunningWorker<TData, TSteps>, session: Session, lastIdleKeepaliveAt: number) {
  const { state, instanceId, wf, idleRepollMs, idleTimeoutMs, pollWorkerCommands, setPhase,
    workflowMutationsAllowed, recoverClaimsFromDeadOrStaleWorkers } = worker
  const parkMs = Math.max(1, Math.min(idleRepollMs, idleTimeoutMs))
  await new Promise<void>((resolve) => {
    if (state.shuttingDown) {
      resolve()
      return
    }
    if (state.wakePending) {
      state.wakePending = false
      resolve()
      return
    }
    parkWorker(state, parkMs, resolve)
  })
  if (state.shuttingDown) return lastIdleKeepaliveAt
  await pollWorkerCommands()
  if (Date.now() - lastIdleKeepaliveAt >= idleTimeoutMs) {
    setPhase('keepalive')
    await runKeepaliveTick({
      instanceId,
      session,
      systems: wf.config.systems,
      recoverOrphanedClaims: async () => workflowMutationsAllowed()
        ? recoverClaimsFromDeadOrStaleWorkers()
        : 0,
    })
    setPhase('idle')
    lastIdleKeepaliveAt = Date.now()
  }
  return lastIdleKeepaliveAt
}
