import type { Command } from "commander";
import { parsePositiveInt } from "@hr-automation/services/cli";
import type { startDashboard } from "./server.js";
import { log } from "@hr-automation/tracker/log";

interface DashboardOptions {
  port?: number;
  prod?: boolean;
  clean?: boolean;
  host?: string;
}

export function registerDashboardCommand(program: Command, start: typeof startDashboard): void {
  program.command("dashboard")
    .description("Start the live monitoring dashboard (run in a separate terminal)")
    .option("-p, --port <port>", "SSE server port", (v) => parsePositiveInt(v, "--port"))
    .option("--host <host>", "Dashboard bind host (non-loopback also requires HRAUTO_DASHBOARD_ALLOW_LAN=1)")
    .option("--prod", "Serve built dashboard instead of Vite dev server")
    .option("--no-clean", "Skip the one-time startup prune of old tracker files")
    .action((opts: DashboardOptions) => launchDashboard(opts, start));
}

async function launchDashboard(opts: DashboardOptions, start: typeof startDashboard): Promise<void> {
  process.env.HR_AUTOMATION_DUO_WEBAUTHN ??= "1";
  log.step(process.env.HR_AUTOMATION_DUO_WEBAUTHN === "1"
    ? "Hands-off Duo ON — daemon logins auto-approve via the enrolled WebAuthn key (set HR_AUTOMATION_DUO_WEBAUTHN=0 to require manual approval)."
    : "Hands-off Duo OFF — daemon logins require manual Duo approval.");

  const port = opts.port ?? 3838;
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
      configFile: "apps/dashboard/vite.config.ts",
      server: { open: true, proxy: { "/api": target, "/events": target, "/screenshots": target } },
    });
    await vite.listen();
    vite.printUrls();
    log.step(`SSE backend on port ${port}`);
  }
}
