import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DaemonPhase } from './daemon-types.js'
import type { Session } from '../kernel/session.js'
import type { ControlWorkerStore } from './worker-store.js'
import { log } from '@hr-automation/tracker/log'

export interface DaemonHttpOpts {
  workflowName: string
  instanceId: string
  getPhase: () => DaemonPhase
  getQueueDepthCache: () => number
  getInFlight: () => { itemId: string; runId: string; taskId?: string; attemptId?: string } | null
  getLastActivity: () => number
  getShuttingDown: () => boolean
  getActiveSession: () => Session | null
  getWorkerStore: () => ControlWorkerStore | null
  setCancelTarget: (target: { itemId: string; runId: string } | null) => void
  setForceShutdown: (value: boolean) => void
  setDrainOnlyShutdown: (value: boolean) => void
  setShuttingDown: (value: boolean) => void
  setReassignInFlight: (value: boolean) => void
  resolveWake: () => void
  resolveShutdown: () => void
  abortLaunchAndKillSession: (reason: string) => void
}

export interface DaemonHttpHandle {
  port: number
  stop(): Promise<void>
}

export function startDaemonHttpServer(opts: DaemonHttpOpts): { server: Server; listenPromise: Promise<DaemonHttpHandle> } {
  const { getActiveSession, resolveWake } = opts
  const server: Server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (req.method === 'GET' && url === '/whoami') {
      return sendIdentity(opts, res)
    }
    if (req.method === 'GET' && url === '/status') {
      return sendStatus(opts, res)
    }
    if (req.method === 'GET' && url.startsWith('/screenshot')) {
      return sendScreenshot(url, getActiveSession(), res)
    }
    if (req.method === 'POST' && url === '/wake') {
      resolveWake()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
      return
    }
    if (req.method === 'POST' && url === '/cancel-current') {
      return cancelCurrent(opts, req, res)
    }
    if (req.method === 'POST' && url === '/stop') {
      return stopWorker(opts, req, res)
    }
    res.writeHead(404)
    res.end()
  })
  const listenPromise = new Promise<DaemonHttpHandle>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        port,
        stop: () => new Promise<void>((res) => server.close(() => res())),
      })
    })
  })
  return { server, listenPromise }
}

function stopWorker(opts: DaemonHttpOpts, req: IncomingMessage, res: ServerResponse) {
  const { setReassignInFlight, setForceShutdown, setDrainOnlyShutdown, setShuttingDown, getWorkerStore, workflowName, instanceId, resolveShutdown, resolveWake, abortLaunchAndKillSession } = opts
  let body = ''
  req.on('data', (c) => {
    body += c
  })
  req.on('end', () => {
    let reassign = false
    try {
      if (body) {
        const parsed = JSON.parse(body) as { reassign?: unknown}
        reassign = parsed.reassign === true
      }
    } catch { log.debug("Malformed stop options, retaining the default shutdown mode") }
    setReassignInFlight(reassign)
    setForceShutdown(true)
    setDrainOnlyShutdown(false)
    setShuttingDown(true)
    const workerStore = getWorkerStore()
    if (workerStore) {
      workerStore.enqueueWorkerCommand({
        commandType: 'stop_worker',
        workflow: workflowName,
        targetWorkerId: instanceId,
        payload: { source: 'http-compat' },
        state: 'completed',
      })
      workerStore.markWorkerStatus({ workerId: instanceId, status: 'draining', phase: 'draining' })
    }
    resolveShutdown()
    resolveWake()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}'); (async (): Promise<void> => {
      await sleep(50)
      abortLaunchAndKillSession('Daemon stop requested')
    })().catch(() => {
    })
  })
  return
}

function cancelCurrent(opts: DaemonHttpOpts, req: IncomingMessage, res: ServerResponse) {
  const { getInFlight, setCancelTarget, getWorkerStore, workflowName, instanceId } = opts
  let body = ''
  req.on('data', (c) => {
    body += c
  })
  req.on('end', () => {
    let parsed: { itemId?: unknown; runId?: unknown}  = {}
    try {
      parsed = body ? (JSON.parse(body) as { itemId?: unknown; runId?: unknown} ) : {}
    } catch { log.debug("Invalid cancellation request body") }
    if (typeof parsed.itemId !== 'string' || typeof parsed.runId !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'itemId and runId are required strings' }))
      return
    }
    const reqItemId = parsed.itemId
    const reqRunId = parsed.runId
    const inFlight = getInFlight()
    if (!inFlight || inFlight.itemId !== reqItemId || inFlight.runId !== reqRunId) {
      res.writeHead(409, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          ok: false,
          error: 'no matching in-flight item — already finished or claim has rotated',
        })
      )
      return
    }
    setCancelTarget({ itemId: reqItemId, runId: reqRunId })
    const workerStore = getWorkerStore()
    if (workerStore && inFlight.taskId) {
      workerStore.enqueueWorkerCommand({
        commandType: 'cancel_task',
        workflow: workflowName,
        targetWorkerId: instanceId,
        targetTaskId: inFlight.taskId,
        payload: { itemId: reqItemId, runId: reqRunId, source: 'http-compat' },
        ...(inFlight.attemptId ? { targetAttemptId: inFlight.attemptId } : {}),
      })
    }
    log.warn(
      `[Daemon ${workflowName}/${instanceId}] cancel-current accepted for item=${reqItemId} runId=${reqRunId}`
    )
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, accepted: true }))
  })
  return
}

function sendStatus(opts: DaemonHttpOpts, res: ServerResponse) {
  const { getInFlight, getActiveSession, workflowName, instanceId, getPhase, getQueueDepthCache, getLastActivity } = opts
  const inFlight = getInFlight()
  const activeSession = getActiveSession()
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(
    JSON.stringify({
      workflow: workflowName,
      instanceId,
      phase: getPhase(),
      queueDepth: getQueueDepthCache(),
      inFlight: inFlight?.itemId ?? null,
      inFlightRunId: inFlight?.runId ?? null,
      lastActivity: new Date(getLastActivity()).toISOString(),
      chromePids: activeSession ? Object.values(activeSession.chromePids) : [],
    })
  )
  return
}

function sendIdentity(opts: DaemonHttpOpts, res: ServerResponse) {
  const { workflowName, instanceId, getShuttingDown } = opts
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(
    JSON.stringify({
      workflow: workflowName,
      instanceId,
      pid: process.pid,
      shuttingDown: getShuttingDown(),
      version: 1,
    })
  )
  return
}
function sendScreenshot(url: string, session: Session | null, res: ServerResponse) {
  const systemId = new URL(url, 'http://localhost').searchParams.get('system') ?? ''
  if (!session || !systemId) {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'system query param + active session required' }))
    return
  }
  session
    .screenshotSystem(systemId)
    .then((buf) => {
      if (!buf) {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'no usable page to capture' }))
        return
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
      res.end(buf)
    })
    .catch((err: unknown) => {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    })
}
