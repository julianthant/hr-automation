import type { Hono } from "hono";
import { accountInput, accountStatus, readAccount, saveAccount, windowsVault, type AccountVault } from "../../../../utils/account.js";
import { REMOTE_ADDRESS_HEADER, isLoopbackHost } from "../security.js";
import type { DashboardHonoDeps } from "../context.js";

export function registerAccountRoutes(app: Hono, deps: DashboardHonoDeps, open: () => AccountVault = windowsVault) {
  // All three actions pass through the operator-token mutation middleware.
  app.post("/api/account", async c => {
    c.header("Cache-Control", "no-store");
    const remote = c.req.header(REMOTE_ADDRESS_HEADER)?.replace(/^::ffff:/, "");
    if (!deps.accessPolicy || !remote || !isLoopbackHost(remote) ||
        !c.req.header("content-type")?.startsWith("application/json")) {
      return c.json({ error: "Only available on the local operator dashboard." }, 403);
    }
    if (open === windowsVault && (process.platform !== "win32" || process.env.VITEST || process.env.HRAUTO_TRACKER_DIR)) {
      return c.json({ error: "Account settings require the local Windows app." }, 503);
    }
    try {
      const body = await c.req.json<{ action?: unknown; account?: unknown }>();
      const vault = open();
      if (body.action === "save") {
        const input = accountInput.safeParse(body.account);
        if (!input.success) return c.json({error:"Invalid account details."}, 400);
        saveAccount(vault, input.data);
      } else if (body.action === "remove") {
        vault.deletePassword();
      } else if (body.action !== "status") {
        return c.json({ error: "Invalid account action." }, 400);
      }
      return c.json(accountStatus(readAccount(vault), process.env));
    } catch {
      return c.json({ error: "Check the account details and Windows Credential Manager." }, 400);
    }
  });
}
