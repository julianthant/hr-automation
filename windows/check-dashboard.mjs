// Run after building the dashboard with node --import tsx windows/check-dashboard.mjs.
// Add --integrated when the account, Duo, preferences and inbox branches are merged.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { strict as assert } from "node:assert";
import { chromium } from "playwright";
import { getRequestListener } from "@hono/node-server";

const integrated = process.argv.includes("--integrated");
const dir = mkdtempSync(join(tmpdir(), "hr-dashboard-check-"));
process.env.HRAUTO_TRACKER_DIR = dir;
process.env.HRAUTO_E2E_STUBS = "1";
const { createDashboardHonoApp } = await import("../src/tracker/dashboard/hono/app.ts");
const { createDashboardAccessPolicy, REMOTE_ADDRESS_HEADER } = await import("../src/tracker/dashboard/hono/security.ts");
const { openStateDb, closeStateDb } = await import("../src/tracker/state/db.ts");
const host = "127.0.0.1";
const server = createServer().listen(0, host);
await once(server, "listening");
const {port} = server.address();
const origin = "http://" + host + ":" + port;
const app = createDashboardHonoApp({
  dir, repoRoot:dir, port, stateDb:openStateDb(dir), projectionReady:true,
  staticDir:resolve("dist/dashboard"), accessPolicy:createDashboardAccessPolicy({port,bindHost:host}),
});
const listen = getRequestListener(app.fetch);
server.on("request", (req,res) => {
  req.headers[REMOTE_ADDRESS_HEADER] = req.socket.remoteAddress;
  listen(req,res);
});
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message.slice(0,160)));
  await page.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin || (req.method() !== "GET" &&
        !["/api/account","/api/settings","/api/notifications"].includes(url.pathname))) {
      errors.push("Unexpected request: " + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const click = name => page.getByRole("button",{name,exact:true}).first().click();
  const open = async () => {
    await page.goto(origin + "/?wf=separations",{waitUntil:"domcontentloaded"});
    await page.locator(".dashboard-shell[data-connected=true]").waitFor();
  };
  await open();
  await click("Search history");
  await page.getByRole("combobox",{name:"Search HR Automation"}).fill("settings");
  await page.keyboard.press("Enter");
  const name = page.locator("#operator-timekeeper-name");
  await name.fill("Synthetic Operator");
  if (integrated) await page.locator("#notify-failure").click();
  await click("Save changes");
  await page.getByText("Settings saved",{exact:true}).first().waitFor({state:"attached"});
  await open();
  await click("Settings");
  assert.equal(await name.inputValue(),"Synthetic Operator");
  if (integrated) {
    assert.equal(await page.locator("#notify-failure").getAttribute("aria-checked"),"false");
    await click("Account");
    assert.equal(await page.locator("#account-duo").getAttribute("href"),"https://duo.ucsd.edu/");
    await page.getByText("Open the updated Windows app to manage this account.").waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(async () => {
      const r = await fetch("/api/notifications", {method:"POST",headers:{"content-type":"application/json"},
        body: JSON.stringify({action:"record",items:[{id:"test",kind:"check",severity:"info",title:"Synthetic notice",ts:Date.now()}]})});
      if (!r.ok) throw Error("Inbox insert failed");
    });
    await page.locator(".notice-bell").click();
    await page.getByText("Synthetic notice").waitFor();
    const response = page.waitForResponse(r => r.url().endsWith("/api/notifications") && r.request().method()==="POST");
    await click("Mark as read");
    assert.ok((await response).ok());
    await open();
    await page.locator(".notice-bell").click();
    await page.getByRole("button",{name:"Mark as unread"}).waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log("Dashboard integration passed");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  closeStateDb(dir);
  rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
