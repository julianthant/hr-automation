import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

test("dashboard responses never grant wildcard CORS", () => {
  for (const path of [
    "apps/server/src/http/responses.ts",
    "apps/server/src/http/sse.ts",
    "apps/server/src/http/app.ts",
  ]) {
    assert.equal(
      source(path).includes('"Access-Control-Allow-Origin": "*"'),
      false,
      `${path} must leave CORS to the strict request boundary`,
    );
  }
});

test("operator authentication middleware is registered before dashboard routes", () => {
  const app = source("apps/server/src/http/app.ts");
  const middleware = app.indexOf("dashboardAccessMiddleware(deps.accessPolicy, log)");
  const firstRouteFamily = app.indexOf("registerProjectionRoutes(app, deps)");
  assert.ok(middleware >= 0, "dashboard access middleware must be registered");
  assert.ok(firstRouteFamily > middleware, "access middleware must precede every route family");
  assert.match(app, /createPublicCaptureHonoApp[\s\S]+registerCaptureRoutes\(app, deps\)/);
  assert.equal(
    /createPublicCaptureHonoApp[\s\S]+register(?:Ops|Ocr|Settings|File|Hub)Routes\(/.test(app),
    false,
    "public Capture app must not register dashboard route families",
  );
});

test("real dashboard servers bind explicitly and receive an access policy", () => {
  const server = source("apps/server/src/server.ts");
  assert.match(server, /createDashboardAccessPolicy\(/);
  assert.match(server, /createDashboardHonoApp\(\{ \.\.\.sharedDeps, accessPolicy \}\)/);
  assert.match(server, /localServer\.listen\(port, host,/);
  assert.match(server, /createPublicCaptureHonoApp\(sharedDeps\)/);
});
