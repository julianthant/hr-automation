// Run after building the dashboard with node --import tsx windows/check-dashboard.mjs.
// Add --integrated when the account, Duo, preferences and inbox branches are merged.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { strict as assert } from "node:assert";
import { chromium } from "playwright";
import { getRequestListener } from "@hono/node-server";

const benchmark = process.argv.includes("--measure-queue");
const integrated = benchmark || process.argv.includes("--integrated");
const totalRows = benchmark ? 2500 : 250;
const shots = process.env.HR_CHECK_SCREENSHOT_DIR ?? (process.env.HR_CHECK_SCREENSHOTS ? ".screenshots" : undefined);
const html = readFileSync("dist/dashboard/index.html", "utf8");
assert.ok(html.includes("alex@example.invalid"), "Missing synthetic launch example");
assert.ok(!/MissingPrivateDataError|private\/values\.json|(?:ucsd|name|id):[a-f0-9]{16}/i.test(html),
  "Private data markers in the dashboard build");
const dir = mkdtempSync(join(tmpdir(), "hr-dashboard-check-"));
process.env.HRAUTO_TRACKER_DIR = dir;
process.env.HRAUTO_E2E_STUBS = "1";
const { createDashboardContext } = await import("@hr-automation/server/listener");
const { createDashboardHonoApp } = await import("../apps/server/src/http/app.ts");
const { createDashboardAccessPolicy, REMOTE_ADDRESS_HEADER } = await import("../apps/server/src/http/security.ts");
const { openStateDb, closeStateDb } = await import("@hr-automation/tracker/state/db");
const host = "127.0.0.1";
const server = createServer().listen(0, host);
await once(server, "listening");
const {port} = server.address();
const origin = "http://" + host + ":" + port;
let savedAccount = null;
const app = createDashboardHonoApp(createDashboardContext({
  accountVault: () => ({
    getPassword: () => savedAccount,
    setPassword: value => { savedAccount = value; },
    deletePassword: () => { savedAccount = null; return true; },
  }),
  dir, repoRoot:dir, port, stateDb:openStateDb(dir), projectionReady:true,
  staticDir:resolve("dist/dashboard"), accessPolicy:createDashboardAccessPolicy({port,bindHost:host}),
}));
if (integrated) {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const { randomUUID } = await import("node:crypto");
  const { rowFilePath, rowsDir, logsDir, logFilePath } = await import("@hr-automation/tracker/paths");
  const { rebuildProjectionForAllDates } = await import("@hr-automation/tracker/state/rebuild");
  const { dateLocal } = await import("@hr-automation/tracker/jsonl");
  const { buildTraceId } = await import("@hr-automation/domain/queue-trace-id");
  const { buildOperatorSubject, operatorSubjectData } = await import("@hr-automation/domain/operator-subject");
  mkdirSync(rowsDir(dir), {recursive:true});
  const day = dateLocal();
  const logs = [];
  const rows = Array.from({length:totalRows}, (_,i) => {
    const id = String(5001+i);
    const runId = randomUUID();
    const at = new Date(day + "T12:00:00");
    at.setSeconds(i);
    if (!benchmark) logs.push(JSON.stringify({workflow:"separations",itemId:id,runId,ts:at.toISOString(),level:"step",message:"Synthetic log entry " + id}));
    const subject = buildOperatorSubject({kind:"document",value:id,prefix:"Separation"});
    return JSON.stringify({workflow:"separations",timestamp:at.toISOString(),id,runId,status:"done",input:{docId:id},
      data:{archetype:"single",queueRowKind:"person",__id:id,__traceId:buildTraceId({code:"se",runId,at}),
        ...operatorSubjectData(subject),docId:id,employeeName:"Sample " + id}});
  });
  writeFileSync(rowFilePath("separations", day, dir), rows.join("\n") + "\n");
  if (logs.length) {
    mkdirSync(logsDir(dir), {recursive:true});
    writeFileSync(logFilePath("separations", day, dir), logs.join("\n") + "\n");
  }
  rebuildProjectionForAllDates(openStateDb(dir), {dir});
}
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
  if (integrated && !benchmark) {
    await page.goto(origin + "/?wf=unknown-fixture", {waitUntil:"domcontentloaded"});
    await page.getByText('Unknown workflow "unknown-fixture"', {exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("wf"), "onboarding");
  }
  await open();
  if (integrated) {
    const rows = page.locator("[data-queue-entry-id]");
    await rows.first().waitFor();
    if (benchmark) {
      const { measureQueue } = await import("../tooling/benchmarks/queue.mjs");
      await measureQueue(page, totalRows);
    }
    const first = await rows.first().getAttribute("data-queue-entry-id");
    assert.ok(await rows.count() < 60, "Expected a windowed queue");
    await page.locator(".relay-queue-body").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForFunction(id => !document.querySelector('[data-queue-entry-id="' + id + '"]'), first);
    await rows.last().click();
    await page.locator(".relay-detail").waitFor();
    if (shots) await page.screenshot({path:join(shots, "queue-window.png")});
  }
  if (integrated && !benchmark) {
    await page.getByText("Synthetic log entry").first().waitFor();
    await checkShortcuts(page);
    await checkReadSwitches(page);
    await checkLightbox(page);
    await checkLogSelection(page, click);
    await checkDuplicateRetry(page);
    await checkUpload(page);
    await checkTypedRun(page);
    await checkSetup(page, click, open, dir);
  }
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
    const user = page.locator("#account-username");
    const password = page.locator("#account-password");
    await user.fill("synthetic");
    await password.fill("sample-only");
    await page.locator("#account-autofill").click();
    await click("Save account");
    await page.getByText("Saved in Windows Credential Manager").waitFor();
    assert.equal(await password.inputValue(),"");
    await open();
    await click("Settings");
    await click("Account");
    await page.getByText("Saved in Windows Credential Manager").waitFor();
    assert.equal(await user.inputValue(),"synthetic");
    assert.equal(await password.inputValue(),"");
    assert.equal(await page.locator("#account-autofill").getAttribute("aria-checked"),"false");
    if (shots) await page.screenshot({path:join(shots, "account-test.png")});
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

async function checkReadSwitches(page) {
  const pattern = "**/api/search?*";
  for (const [width, height, theme] of [[1024, 720, "light"], [1366, 768, "dark"]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => {
      document.documentElement.classList.toggle("dark", value === "dark");
      document.documentElement.dataset.demoTheme = value;
    }, theme);
    const held = Promise.withResolvers();
    let count = 0;
    await page.route(pattern, async route => {
      const n = ++count;
      if (n === 1) await held.promise;
      await route.fulfill({ json: [{ workflow: "separations", id: "test", status: "done", summary: "Synthetic match " + n }] });
    });
    await page.keyboard.press("/");
    const search = page.getByRole("combobox", { name: "Search HR Automation" });
    try {
      for (const term of ["alpha", "beta", "alpha"]) {
        const started = page.waitForRequest(pattern);
        await search.fill(term);
        await started;
      }
      await page.getByRole("option", { name: /Synthetic match 3/ }).waitFor();
      held.resolve();
      await search.press("ArrowDown");
      assert.equal(await page.getByRole("option", { name: /Synthetic match [12]/ }).count(), 0);
      await search.press("Control+a");
      await search.press("Backspace");
      assert.equal(await search.inputValue(), "");
      await search.press("Escape");
      await page.waitForFunction(() => document.activeElement?.id === "history-search");
    } finally {
      held.resolve();
      await page.unroute(pattern);
    }
  }
}

async function checkDuplicateRetry(page) {
  const pattern = "**/api/oath-upload/check-duplicate?*";
  const held = Promise.withResolvers();
  let count = 0;
  await page.route(pattern, async route => {
    const n = ++count;
    if (n === 1) await held.promise;
    await route.fulfill({ json: n === 2 ? { ok: false, error: "Synthetic failure" } : { ok: true, priorRuns: [] } });
  });
  await page.getByRole("button", { name: "Start run: Oath Upload" }).click();
  const dialog = page.getByRole("dialog");
  const pick = text => dialog.locator('input[type="file"]').setInputFiles({
    name: "example.pdf", mimeType: "application/pdf", buffer: Buffer.from(text),
  });
  const started = page.waitForRequest(pattern);
  await pick("first");
  await started;
  await dialog.getByRole("button", { name: "Remove example.pdf" }).click();
  await pick("second");
  await dialog.getByText(/Duplicate check failed: Synthetic failure/).waitFor();
  held.resolve();
  const next = dialog.getByRole("button", { name: "Continue" });
  assert.ok(await next.isDisabled());
  await dialog.getByRole("button", { name: "Retry duplicate check" }).click();
  await next.click();
  await dialog.getByText("PDF selection ready").waitFor();
  assert.equal(count, 3);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.unroute(pattern);
}

async function checkShortcuts(page) {
  const press = key => page.keyboard.press(key);
  const drawer = page.locator("#terminal-drawer");
  const rows = page.locator("[data-queue-entry-id]");
  const log = id => page.getByText("Synthetic log entry " + id, { exact: true }).first();
  const last = await rows.last().getAttribute("data-queue-entry-id");
  const previous = await rows.nth(-2).getAttribute("data-queue-entry-id");
  await log(last).waitFor();
  const runs = "**/api/runs?*";
  const pending = Promise.withResolvers();
  await page.route(runs, async route => {
    await pending.promise;
    await route.continue();
  });
  try {
    const reading = page.waitForRequest(runs);
    await press("ArrowUp");
    await reading;
    await log(previous).waitFor();
    assert.equal(await log(last).count(), 0);
    await press("ArrowDown");
  } finally {
    pending.resolve();
    await page.unroute(runs);
  }
  await log(last).waitFor();
  await press("/");
  const search = page.getByRole("combobox", { name: "Search HR Automation" });
  await search.waitFor();
  assert.ok(await search.evaluate(el => document.activeElement === el));
  await press("Control+j");
  await press("ArrowUp");
  await press("Escape");
  await page.waitForFunction(() => document.activeElement?.id === "history-search");
  assert.equal(await drawer.getAttribute("aria-hidden"), "true");
  assert.ok(await log(last).isVisible());
  await press("Control+j");
  await checkDrawerVisibility(page, drawer);
  await press("Control+j");
  await press("?");
  await page.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
  await press("Control+j");
  await press("ArrowUp");
  await press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await drawer.getAttribute("aria-hidden"), "true");
  assert.ok(await log(last).isVisible());
}

async function checkDrawerVisibility(page, drawer) {
  const clock = drawer.locator(".tabular-nums").filter({ hasText: /\d+:\d+:\d+/ });
  await clock.waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const paused = await clock.textContent();
  await page.waitForTimeout(1150);
  assert.equal(await clock.textContent(), paused);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.notEqual(await clock.textContent(), paused);
}

async function checkLightbox(page) {
  const pattern = "**/api/screenshots?*";
  const files = ["a", "b", "c"].map(system => ({
    system, path: system + ".png", url: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'/%3E",
  }));
  await page.route(pattern, route => route.fulfill({
    json: [{ ts: Date.now(), kind: "manual", label: "Synthetic evidence", step: null, files }],
  }));
  await page.getByRole("tab", { name: "Screenshots" }).click();
  const open = page.getByRole("button", { name: /Open .*Synthetic evidence/ });
  const viewer = page.getByRole("dialog", { name: "Media viewer" });
  for (let i = 0; i < 2; i++) {
    await open.click();
    await viewer.getByRole("img", { name: "a", exact: true }).waitFor();
    await page.keyboard.press("ArrowRight");
    await viewer.getByRole("img", { name: "b", exact: true }).waitFor();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await viewer.getByRole("img", { name: "c", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    await page.keyboard.press("ArrowLeft");
    assert.equal(await viewer.count(), 0);
  }
  await page.unroute(pattern);
  await page.getByRole("tab", { name: "Logs" }).click();
}

async function checkLogSelection(page, click) {
  const rows = page.locator("[data-queue-entry-id]");
  const filter = page.getByRole("textbox", { name: "Filter log lines" });
  await click("Search logs");
  await filter.fill("Synthetic");
  await click("Maximize tab content");
  await page.getByRole("button", { name: "Exit fullscreen" }).waitFor();
  await rows.first().click();
  await page.getByRole("button", { name: "Maximize tab content" }).waitFor();
  assert.equal(await filter.inputValue(), "Synthetic");
  await filter.press("Escape");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search logs");
  await page.getByRole("tab", { name: "Screenshots" }).press("Enter");
  await rows.last().click();
  assert.equal(await page.getByRole("tab", { name: "Screenshots" }).getAttribute("aria-selected"), "true");
  await page.getByRole("tab", { name: "Logs" }).press("Enter");
}

async function checkDraft(page, click) {
  const name = page.locator("#operator-timekeeper-name");
  const alerts = page.locator("#notify-failure");
  const original = await name.inputValue();
  const enabled = await alerts.getAttribute("aria-checked");
  await name.fill("Unsaved example");
  await alerts.press("Space");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await click("Settings");
  assert.equal(await name.inputValue(), "Unsaved example");
  assert.notEqual(await alerts.getAttribute("aria-checked"), enabled);
  await click("Discard changes");
  assert.equal(await name.inputValue(), original);
  assert.equal(await alerts.getAttribute("aria-checked"), enabled);
}

async function checkUpload(page) {
  const pattern = "**/api/ocr/prepare";
  await page.route(pattern, route => route.fulfill({
    status: 400, json: { ok: false, error: "Synthetic upload stopped" },
  }));
  await page.getByRole("button", { name: /Start run: I-9 Check/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await dialog.getByRole("button", { name: "Continue" }).click();
  const pending = page.waitForRequest(pattern);
  await dialog.getByRole("button", { name: "Start run", exact: true }).click();
  const request = await pending;
  assert.equal(request.method(), "POST");
  assert.ok(request.headers()["x-hr-auto-operator-token"]);
  assert.match(request.headers()["content-type"], /^multipart\/form-data;/);
  assert.ok(request.postDataBuffer().includes('filename="synthetic.pdf"'));
  await dialog.getByText("Synthetic upload stopped").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /Start run: I-9 Check/i }).click();
  assert.equal(await dialog.locator('input[type="file"]').evaluate(input => input.files.length), 0);
  assert.equal(await dialog.getByText("Synthetic upload stopped").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.unroute(pattern);
}

async function checkTypedRun(page) {
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Start run: Person Lookup" }).click();
  const text = dialog.locator("textarea");
  const crm = dialog.getByRole("switch", { name: "CRM check" });
  assert.equal(await crm.getAttribute("aria-checked"), "true");
  await text.fill("Example, Taylor; 10000001\n10000001");
  await dialog.getByText("2 runs", { exact: true }).first().waitFor();
  await dialog.getByRole("button", { name: "Match", exact: true }).click();
  assert.equal(await text.inputValue(), "");
  assert.equal(await crm.getAttribute("aria-checked"), "false");
  await text.fill("Example, Taylor, x, x");
  await dialog.getByText(/Entry 1: enter Last/).waitFor();
  await text.fill("Example, Taylor, 01/01/2000, x");
  await dialog.getByText("Example, Taylor · Masked", { exact: true }).waitFor();
  assert.ok(!(await dialog.innerText()).includes("01/01/2000"));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Start run: Onboarding" }).click();
  await text.fill("sample@example.invalid");
  await dialog.getByRole("button", { name: "Rehire", exact: true }).click();
  assert.equal(await text.inputValue(), "sample@example.invalid");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

async function checkSetup(page, click, open, dir) {
  const setup = page.getByRole("button", { name: "Finish setup" });
  assert.equal(await setup.count(), 0);
  await click("Settings");
  await page.getByText("Open the packaged Windows app to manage folders.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Open folder" }).count(), 0);
  await page.keyboard.press("Escape");
  const pattern = "**/api/settings";
  await page.route(pattern, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const settings = await response.json();
    const path = settings.override?.paths?.workspaceDir ?? join(dir, "default workspace");
    await route.fulfill({ response, json: { ...settings, workspace: { path, available: true, native: true } } });
  });
  await open();
  await page.evaluate(() => {
    const webview = new EventTarget();
    webview.postMessage = () => webview.dispatchEvent(new MessageEvent("message", { data: "workspace|cancel" }));
    window.chrome ??= {};
    window.chrome.webview = webview;
  });
  await setup.waitFor();
  assert.equal(await setup.count(), 1);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.locator("[data-queue-entry-id]").first().click();
  await page.locator(".relay-detail").waitFor();
  for (const [width, height, theme] of [[1024, 720, "light"], [1366, 768, "dark"]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => {
      document.documentElement.classList.toggle("dark", value === "dark");
      document.documentElement.dataset.demoTheme = value;
    }, theme);
    if (shots) {
      await page.locator(".relay-log-head").waitFor();
      await page.screenshot({path:join(shots, "queue-" + theme + ".png"), animations:"disabled"});
    }
    await setup.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "operator-timekeeper-name");
    await page.getByText("Workspace folder").waitFor();
    if (shots) await page.screenshot({path:join(shots, "settings-" + theme + ".png")});
    await checkDraft(page, click);
    await click("Change");
    assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0);
    assert.ok(await page.locator(".settings-content").evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press("Escape");
    await setup.waitFor();
  }
  await page.route("**/api/runs/plan", route => route.fulfill({
    status: 400, json: { ok: false, error: "Enter your timekeeper name in Settings > General." },
  }));
  await page.getByRole("button", { name: /Start run: Kuali/i }).click();
  await page.locator('[role="dialog"] textarea').fill("50123");
  await click("Continue");
  await click("Open General");
  await page.waitForFunction(() => document.activeElement?.id === "operator-timekeeper-name");
  await page.keyboard.press("Escape");
  await page.unroute(pattern);
}
