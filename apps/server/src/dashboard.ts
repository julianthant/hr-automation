import type { Command } from "commander";
import { parsePositiveInt } from "../../../src/cli-helpers.js";
import { startNgrokTunnel, type NgrokTunnel } from "../../../src/services/capture/ngrok.js";
import type { startDashboard } from "../../../src/tracker/dashboard.js";
import { log } from "../../../src/utils/log.js";

interface DashboardOptions {
  port?: number;
  prod?: boolean;
  clean?: boolean;
  captureNgrok?: boolean;
  captureNgrokUrl?: string;
  host?: string;
}

export function registerDashboardCommand(program: Command, start: typeof startDashboard): void {
  program.command("dashboard")
    .description("Start the live monitoring dashboard (run in a separate terminal)")
    .option("-p, --port <port>", "SSE server port", (v) => parsePositiveInt(v, "--port"))
    .option("--host <host>", "Dashboard bind host (non-loopback also requires HRAUTO_DASHBOARD_ALLOW_LAN=1)")
    .option("--prod", "Serve built dashboard instead of Vite dev server")
    .option("--no-clean", "Skip the one-time startup prune of old tracker files")
    .option("--capture-ngrok", "Start ngrok and use its public URL for phone Capture QR links")
    .option("--capture-ngrok-url <url>", "Optional static ngrok URL/domain to pass to ngrok --url")
    .action((opts: DashboardOptions) => launchDashboard(opts, start));
}

async function launchDashboard(opts: DashboardOptions, start: typeof startDashboard): Promise<void> {
  process.env.HR_AUTOMATION_DUO_WEBAUTHN ??= "1";
  log.step(process.env.HR_AUTOMATION_DUO_WEBAUTHN === "1"
    ? "Hands-off Duo ON — daemon logins auto-approve via the enrolled WebAuthn key (set HR_AUTOMATION_DUO_WEBAUTHN=0 to require manual approval)."
    : "Hands-off Duo OFF — daemon logins require manual Duo approval.");

  const port = opts.port ?? 3838;
  await configureCapture(opts, port + 1);
  start("all", port, {
    noClean: opts.clean === false,
    serveStatic: Boolean(opts.prod),
    dir: process.env.HRAUTO_TRACKER_DIR,
    host: opts.host,
  });

  if (opts.prod) {
    log.success(`Dashboard running at http://localhost:${port}`);
    log.step("Press Ctrl+C to stop.");
  } else {
    const { createServer } = await import("vite");
    const target = `http://127.0.0.1:${port}`;
    const vite = await createServer({
      configFile: "vite.dashboard.config.ts",
      server: { open: true, proxy: { "/api": target, "/events": target, "/screenshots": target } },
    });
    await vite.listen();
    vite.printUrls();
    log.step(`SSE backend on port ${port}`);
  }
}

async function configureCapture(opts: DashboardOptions, port: number): Promise<void> {
  const url = opts.captureNgrokUrl ?? process.env.CAPTURE_NGROK_URL;
  if (opts.captureNgrok || url || process.env.CAPTURE_NGROK === "1") {
    if (process.env.CAPTURE_PUBLIC_URL) log.step("Replacing the configured Capture URL with the ngrok URL.");
    log.step(`Starting ngrok tunnel for Capture on port ${port}`);
    const tunnel = await startNgrokTunnel(port, { url });
    if (!tunnel) {
      log.error("Capture ngrok tunnel did not start. Check ngrok configuration and restart. No LAN fallback will be used.");
      process.exit(1);
    }
    process.env.CAPTURE_PUBLIC_URL = tunnel.url;
    registerTunnelCleanup(tunnel);
  }
  if (process.env.CAPTURE_PUBLIC_URL) {
    log.step("Capture QR will use the configured public URL.");
  } else {
    log.warn("Capture disabled: no public URL (start with --capture-ngrok or set CAPTURE_PUBLIC_URL). /api/capture/start will return 503; everything else works.");
  }
}

function registerTunnelCleanup(tunnel: NgrokTunnel): void {
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    tunnel.stop();
  };
  process.once("exit", stop);
  process.once("SIGINT", () => {
    stop();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    stop();
    process.exit(143);
  });
}
