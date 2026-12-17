import type { Hono } from "hono";
import type { DashboardHonoDeps } from "../context.js";
import { postJson } from "../post-helper.js";
import {
  autoRecoveryBody,
  browserKillBody,
  browserTargetBody,
  daemonsSpawnBody,
  daemonsStopBody,
  queueBumpBody,
  workerBody,
  zodParse,
} from "../request-schemas.js";
import { jsonResponse } from "../responses.js";

export function registerWorkerRoutes(app: Hono, deps: DashboardHonoDeps): void {
  registerBrowserRoutes(app, deps);
  registerDaemonRoutes(app, deps);
}

function registerBrowserRoutes(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/browser/kill", async (c) => {
    return postJson(c, zodParse(browserKillBody), deps.services.control.killBrowser, 202);
  });

  app.post("/api/browser/refresh", async (c) => {
    return postJson(c, zodParse(browserTargetBody), deps.services.control.refreshBrowser, 202);
  });

  app.post("/api/browser/focus", async (c) => {
    return postJson(c, zodParse(browserTargetBody), deps.services.control.focusBrowser, 202);
  });

  app.post("/api/browser/reopen", async (c) => {
    return postJson(c, zodParse(browserTargetBody), deps.services.control.reopenBrowser, 202);
  });

  app.post("/api/browser/check", async (c) => {
    return postJson(c, zodParse(browserTargetBody), deps.services.control.healthCheckBrowser, 202);
  });

  app.get("/api/browser/screenshot", async (c) => {
    const workflow = c.req.query("workflow") ?? "";
    const instance = c.req.query("instance") ?? "";
    const systemId = c.req.query("systemId") ?? "";
    if (!workflow || !instance || !systemId) {
      return jsonResponse({ ok: false, error: "workflow, instance, systemId are required" }, 400);
    }
    const port = await deps.services.control.browserPort(workflow, instance);
    if (port == null) {
      return jsonResponse({ ok: false, error: `no live daemon for instance '${instance}'` }, 404);
    }
    try {
      const upstream = await fetch(`http://127.0.0.1:${port}/screenshot?system=${encodeURIComponent(systemId)}`);
      if (!upstream.ok) {
        return jsonResponse({ ok: false, error: `daemon returned ${upstream.status}` }, 502);
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      return new Response(buf, { headers: { "content-type": "image/png", "cache-control": "no-store" } });
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 502);
    }
  });

  app.post("/api/browser/auto-recovery", async (c) => {
    return postJson(c, zodParse(autoRecoveryBody), deps.services.control.setAutoRecovery, 202);
  });
}

function registerDaemonRoutes(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/worker/drain", async (c) => {
    return postJson(c, zodParse(workerBody), deps.services.control.drainWorker, 202);
  });

  app.post("/api/worker/stop", async (c) => {
    return postJson(c, zodParse(workerBody), deps.services.control.stopWorker, 202);
  });

  app.post("/api/queue/bump", async (c) => {
    return postJson(c, zodParse(queueBumpBody), deps.services.control.queueBump);
  });

  app.get("/api/daemons", async (c) => {
    const workflow = c.req.query("workflow") ?? undefined;
    return jsonResponse(await deps.services.control.daemonsList(workflow));
  });

  app.post("/api/daemons/spawn", async (c) => {
    return postJson(c, zodParse(daemonsSpawnBody), (body) => {
      const handler = deps.services.control.daemonsSpawn;
      void handler(body).catch((err) => {
        deps.services.log.error(`[POST /api/daemons/spawn] background spawn failed: ${deps.services.errorMessage(err)}`);
      });
      return { ok: true, queued: body.count };
    }, 202);
  });

  app.post("/api/daemons/stop", async (c) => {
    return postJson(c, zodParse(daemonsStopBody), deps.services.control.daemonsStop);
  });

  app.get("/api/queue-depth", () => {
    return jsonResponse(deps.services.control.queueDepth());
  });
}
