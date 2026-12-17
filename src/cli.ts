import { Command } from "commander";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { requireEnv } from "@hr-automation/services/cli";
import { launchBrowser } from "@hr-automation/browser/launch";
import { DUO_LOGIN_FLOWS } from "@hr-automation/systems/auth/duo-login-flows";
import { isDuoWebAuthnEnabled } from "@hr-automation/browser/auth/duo-webauthn";
import "@hr-automation/workflows/ocr";
import { exportToExcel } from "@hr-automation/services/workbooks/export-excel";
import { startDashboard } from "@hr-automation/server/listener";
import { stopDaemons } from "@hr-automation/runtime/daemon/client";
import { registerDashboardCommand } from "@hr-automation/server";

declare const __HRAUTO_BUNDLED__: boolean;

const program = new Command();

program
  .name("hr-auto")
  .description("UCPath HR Automation Tool")
  .version("0.1.0");

// ─── test-login ───

const DEFAULT_DUO_FLOW_KEYS = ["ucpath", "crm"];

function resolveDuoFlows(opts: {
  all?: boolean;
  systems?: string;
}): typeof DUO_LOGIN_FLOWS {
  if (opts.all) return DUO_LOGIN_FLOWS;
  const requested = opts.systems
    ? opts.systems.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_DUO_FLOW_KEYS;
  const known = new Set(DUO_LOGIN_FLOWS.map((f) => f.key));
  const unknown = requested.filter((k) => !known.has(k));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown system(s): ${unknown.join(", ")}. Valid: ${DUO_LOGIN_FLOWS.map((f) => f.key).join(", ")}`,
    );
  }
  return DUO_LOGIN_FLOWS.filter((f) => requested.includes(f.key));
}

async function runLogin(label: string, fn: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const ok = await fn();
      if (ok) return true;
      log.warn(`${label} login attempt ${attempt} failed`);
    } catch (err) {
      log.warn(`${label} login attempt ${attempt} failed: ${errorMessage(err)}`);
    }
  }
  return false;
}

/**
 * Run the selected Duo SSO flows, each in a fresh browser, and print a
 * per-system pass/fail table. Returns true only if every flow passed. Unlike a
 * fail-fast loop, every flow is attempted so one failure doesn't mask the rest.
 */
async function runAuthSweep(flows: typeof DUO_LOGIN_FLOWS): Promise<boolean> {
  const handsOff = isDuoWebAuthnEnabled();
  log.step(
    `Testing ${flows.length} Duo SSO flow(s): ${flows.map((f) => f.label).join(", ")} | hands-off WebAuthn: ${handsOff ? "ON" : "OFF (manual Duo)"}`,
  );

  const results: Array<{ label: string; ok: boolean }> = [];
  for (const flow of flows) {
    log.step(`Starting ${flow.label} authentication...`);
    const ok = await runLogin(flow.label, async () => {
      const session = await launchBrowser();
      try {
        return await flow.run(session.page);
      } finally {
        await session.browser?.close();
      }
    });
    results.push({ label: flow.label, ok });
  }

  log.step("── Duo login results ──");
  for (const r of results) {
    if (r.ok) log.success(`  PASS  ${r.label}`);
    else log.error(`  FAIL  ${r.label}`);
  }
  return results.every((r) => r.ok);
}

program
  .command("test-login")
  .description(
    "Test UCSD SSO + Duo authentication. Default: UCPath + ACT CRM. " +
      "Set HR_AUTOMATION_DUO_WEBAUTHN=1 to verify hands-off WebAuthn approval.",
  )
  .option(
    "--all",
    "Test every Duo SSO flow (UCPath, CRM, UKG, Kuali, New Kronos, ServiceNow)",
  )
  .option(
    "--systems <list>",
    "Comma-separated subset: ucpath,crm,ukg,kuali,newkronos,servicenow,onbase,i9",
  )
  .action(async (opts: { all?: boolean; systems?: string }) => {
    requireEnv();

    try {
      const flows = resolveDuoFlows(opts);
      const ok = await runAuthSweep(flows);
      if (!ok) {
        log.error("One or more Duo logins failed");
        process.exit(1);
      }
      log.success("Authentication complete");
    } catch (err) {
      log.error(`Authentication failed: ${errorMessage(err)}`);
      process.exit(1);
    }
  });

// ─── dashboard ───

let resolveDataBankIndex: ((path: string) => string) | undefined;
if (typeof __HRAUTO_BUNDLED__ === "undefined") {
  resolveDataBankIndex = (await import("./private-data.js")).readPrivateIfListed;
}
registerDashboardCommand(program, (workflow, port, options) =>
  startDashboard(workflow, port, { ...options, resolveDataBankIndex }));

// ─── export ───

program
  .command("export <workflow>")
  .description("Export JSONL tracker data to Excel")
  .option("-o, --output <path>", "Output file path")
  .action(async (workflow: string, opts: { output?: string }) => {
    await exportToExcel(workflow, opts.output);
  });

// ─── daemon lifecycle (stop only) ───

program
  .command("daemon-stop <workflow>")
  .description("Stop all alive daemons for a workflow. Default: soft (drain in-flight, re-queue on exit).")
  .option("-f, --force", "Mark in-flight items as failed instead of re-queueing")
  .action(async (workflow: string, opts: { force?: boolean }) => {
    const n = await stopDaemons(workflow, !!opts.force);
    console.log(`Sent stop to ${n} daemon(s) for '${workflow}'.`);
  });

program.parse();
