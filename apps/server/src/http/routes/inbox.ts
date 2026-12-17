import type { Hono } from "hono";
import type { DashboardHonoDeps } from "../context.js";

export function registerInboxRoutes(app: Hono, deps: DashboardHonoDeps) {
  const { inbox, mutation } = deps.services.notifications;
  app.get("/api/notifications", c => {
    c.header("Cache-Control", "no-store");
    return c.json(inbox());
  });
  app.post("/api/notifications", async c => {
    const edit = mutation.safeParse(await c.req.json());
    if (!edit.success) return c.json({ error: "Invalid inbox update" }, 400);
    inbox(edit.data);
    return c.json({ok: true});
  });
}
