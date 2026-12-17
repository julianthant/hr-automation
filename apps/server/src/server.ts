import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { dashboardRuntime } from "./dashboard-runtime.js";
import type { DashboardHonoDeps } from "./http/context.js";
import { createDashboardHonoApp } from "./http/app.js";
import {
  createDashboardAccessPolicy,
  REMOTE_ADDRESS_HEADER,
  resolveDashboardBindHost,
} from "./http/security.js";

const { log, services, prepareTracker, defaultDir } = dashboardRuntime;
export type DashboardServices = ReturnType<typeof services>;
type Options = { port?: number } & Parameters<typeof services>[0] & Pick<DashboardHonoDeps, "accessPolicy" | "workflow" | "staticDir">;

export function createDashboardContext(options: Options): DashboardHonoDeps {
  const { workflow, staticDir, accessPolicy, dir } = options;
  return { workflow, staticDir, accessPolicy, dir, services: services(options) };
}

let server: Server | null = null;

function withTrustedRemoteAddress(
  listener: (req: IncomingMessage, res: ServerResponse) => void,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    req.headers[REMOTE_ADDRESS_HEADER] = req.socket.remoteAddress ?? "";
    listener(req, res);
  };
}

export interface StartDashboardOptions {
  noClean?: boolean;
  cleanMaxAgeDays?: number;
  dir?: string;
  screenshotsDir?: string;
  serveStatic?: boolean;
  host?: string;
  repoRoot?: string;
  resolveDataBankIndex?: (path: string) => string;
}

export interface CreateDashboardServerOptions extends StartDashboardOptions {
  staticDir?: string;
  workflow?: string;
  port?: number;
}

export function startDashboard(
  workflow: string,
  port: number = 3838,
  opts: StartDashboardOptions = {},
): void {
  if (server) return;
  server = createDashboardServer({ ...opts, workflow, port });
}

export function createDashboardServer(opts: CreateDashboardServerOptions = {}): Server {
  const workflow = opts.workflow ?? "onboarding";
  const port = opts.port ?? 3838;
  const dir = opts.dir ?? defaultDir;
  const host = resolveDashboardBindHost(opts.host);
  const repoRoot = opts.repoRoot ?? process.cwd();
  const tracker = prepareTracker({ ...opts, dir, repoRoot });
  const staticDir = opts.staticDir ?? (opts.serveStatic ? resolve(process.cwd(), "dist/dashboard") : undefined);
  const sharedDeps = createDashboardContext({
    dir,
    stateDb: tracker.stateDb,
    workflow,
    projectionReady: tracker.projectionReady,
    staticDir,
    screenshotsDir: opts.screenshotsDir,
    repoRoot,
    resolveDataBankIndex: opts.resolveDataBankIndex,
  });
  const accessPolicy = createDashboardAccessPolicy({ port, bindHost: host });
  const honoApp = createDashboardHonoApp({ ...sharedDeps, accessPolicy });
  const requestListener = withTrustedRemoteAddress(getRequestListener(honoApp.fetch));

  const localServer: Server = createServer(requestListener);
  const stopBackgroundWork = tracker.startMaintenance();
  localServer.on("close", () => stopBackgroundWork());

  localServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      log.step(`Dashboard port ${port} in use — skipping (another instance may be running)`);
      stopBackgroundWork();
      if (server === localServer) server = null;
    }
  });

  localServer.listen(port, host, () => {
    const addr = localServer.address();
    const boundPort = typeof addr === "object" && addr ? addr.port : port;
    if (port !== 0) {
      log.step(`Live dashboard: http://${host}:${boundPort}`);
    }
  });

  return localServer;
}

export function stopDashboard(): void {
  if (server) {
    server.close();
    server = null;
  }
}
