import process from "node:process";
import { URL } from "node:url";
import { log } from "node:console";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";

const shots = await mkdtemp(join(tmpdir(), "relay-surfaces-"));
process.env.HRAUTO_TRACKER_DIR = join(shots, "tracker");

const entry = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./index.css";
import { DashboardApp } from "./App.js";
import { SettingsContext } from "./components/hooks/useSettings.js";
import { DEFAULT_OPERATOR_SETTINGS } from "@hr-automation/domain/settings/types";
import { sseHub } from "./lib/sse-hub.js";
import { toast } from "./lib/notify.js";
import { OcrReviewPane } from "./components/ocr/OcrReviewPane.js";
import { PrepReviewPersonSection } from "./components/ocr/PrepReviewPersonSection.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import { LogStream } from "./components/log-panel/LogStream.js";
import { StepPipeline } from "./components/log-panel/StepPipeline.js";
import { RunModal } from "./components/run-modal/RunModal.js";
import { WorkflowsProvider } from "./lib/workflows-context.js";
import { AppErrorBoundary } from "./components/shared/AppErrorBoundary.js";

const root = createRoot(globalThis.document.getElementById("root"));
const render = element => flushSync(() => root.render(element));
const subs = new Set();
sseHub.subscribe = (topic, params, receive, fail) => {
  const sub = { topic, params, receive, fail };
  subs.add(sub);
  return () => subs.delete(sub);
};

function review(width, id, count) {
  const records = Array.from({ length: count }, (_, i) => ({
    formKind: "oath", sourcePage: 1, rowIndex: i, employeeId: "12345678",
    employeeSigned: true, officerSigned: true, dateSigned: null, notes: [], warnings: ["Check signature"],
    printedName: "Sample Person " + i, matchState: "matched", selected: true, documentType: "expected",
  }));
  const data = { mode: "prepare", formType: "oath", records: JSON.stringify(records), emptyPages: count > 1 ? "[2]" : "[]",
    failedPages: count > 1 ? JSON.stringify([{page: 3, error: "Unreadable " + "line".repeat(32), attempts: 1, attemptedKeys: []}]) : "[]",
    pageStatusSummary: count === 1 ? JSON.stringify({total: 1}) : undefined,
    pdfFileId: id, pdfOriginalName: "Source " + id + ".pdf" };
  const entry = { id, workflow: "ocr", runId: id, parentRunId: "fixture", status: "running", step: "awaiting-approval", data };
  render(<div style={{width}} className="relay-detail flex h-screen">
    <OcrReviewPane entry={entry} onClose={() => {}} onReupload={() => {}} />
  </div>);
}

function Broken() { throw new Error("Synthetic render error"); }
const auth = Array.from({length: 22}, (_, i) => "auth:Sign in to service " + i + (i === 2 ? "X".repeat(70) : ""));
globalThis.fixture = {
  settings: DEFAULT_OPERATOR_SETTINGS, review, toast,
  app: () => render(<DashboardApp />),
  crash: () => render(<AppErrorBoundary><Broken /></AppErrorBoundary>),
  emit: (value, topic = "entries") => flushSync(() => {
    for (const s of subs) if (s.topic === topic) value ? s.receive(value, undefined, 1) : s.fail?.();
  }),
  logs: width => render(<TooltipProvider><div style={{width}} className="relay-detail flex h-screen">
    <LogStream logs={["success", "waiting", "step"].map((level, i) => ({
      level, message: "Sample " + i, count: 1, ts: new Date(i * 1000).toISOString(),
    }))} loading={false} previewAvailable editDataAvailable viewDataAvailable headingSlot={<h2>Sample run</h2>}
      summarySlot={<StepPipeline steps={[...auth, "prepare", "check", "verify", "finish"]} currentStep={auth[4]}
        status="running" stepDurations={{[auth[0]]:1200}} />} footerRunLabel="Attempt 1" onToggleMaximize={() => {}} />
  </div></TooltipProvider>),
  person: width => render(<div style={{width}}><PrepReviewPersonSection workflow="ocr" parentRunId="fixture"
    pages={[{page: 1, label: "Section A"}, {page: 2, label: "Section B"}]} fileId="person" formCard={<button>Review</button>} /></div>),
  upload: () => render(<WorkflowsProvider><SettingsContext.Provider value={{}}><RunModal open workflow="ocr" onOpenChange={() => {}}
    reuploadFor={{sessionId: "fixture", previousRunId: "fixture"}} /></SettingsContext.Provider></WorkflowsProvider>),
};
`;

async function fixtureHtml() {
  const result = await build({
    configFile: "apps/dashboard/vite.config.ts", logLevel: "error", build: { write: false },
    plugins: [{
      name: "synthetic-surfaces", enforce: "pre",
      load(id) { if (id.endsWith("/apps/dashboard/src/main.tsx")) return entry; },
    }],
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  return bundle.output.find(file => file.fileName === "index.html").source;
}

const long = "Sample" + "Folder".repeat(25);
async function respond(route, state) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname;
  if (url.origin !== "http://fixture.invalid") return route.abort();
  if (path === "/api/account" && request.postDataJSON().action === "status") {
    if (state.account) {
      await state.account.promise;
      return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({ json: { username: "sample", configured: true, source: "windows", autofill: true } });
  }
  if (path === "/api/runs/source" && request.method() === "POST") {
    state.source = request.postDataJSON();
    return route.fulfill({status: 400, json: {ok: false, error: "Synthetic source unavailable"}});
  }
  if (path === "/api/notifications") return route.fulfill({ json: [{key: "a", item: {
    id: "a", title: "Check " + long, description: long, kind: "failure", severity: "error", ts: Date.now(),
    source: "ocr", traceId: long, entityRef: {workflow: "ocr", id: "a", runId: "r"},
  }}] });
  if (request.method() !== "GET") {
    state.writes.push(path);
    return route.abort();
  }
  if (path === "/") return route.fulfill({ contentType: "text/html", body: state.html });
  if (path === "/api/workflow-definitions") {
    if (state.registry) {
      await state.registry.promise;
      return route.fulfill({status: 503, json: {}});
    }
    return route.fulfill({json: ["ocr", "onboarding"].map(name => ({
      name, label: name === "ocr" ? "OCR" : "Onboarding", steps: ["prepare", "verify"], systems: [], detailFields: [],
    }))});
  }
  if (path === "/api/settings") return route.fulfill({json: {ok: true, settings: state.settings,
    workspace: {path: "C:/Samples/" + long, available: true, native: true}, configuration: {state: "missing"}}});
  if (path === "/api/search" && url.searchParams.get("q") === "older") {
    await state.delayed.promise;
    return route.fulfill({json: [{workflow: "ocr", id: "stale", status: "done", summary: "Obsolete result"}]});
  }
  if (path === "/api/search") return route.fulfill({status: 503, json: {}});
  if (path.includes("sharepoint")) return route.fulfill({json: {queued: [], inFlight: null}});
  if (path === "/api/preflight") return route.fulfill({json: {checks: []}});
  if (path === "/api/task-dependencies") return route.fulfill({json: {ok: true, children: []}});
  if (path.startsWith("/api/files/")) return route.fulfill(path.includes("/broken/") ? {status: 404} : {
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="460"><rect width="400" height="460" fill="white"/><text x="20" y="30">Example source</text></svg>',
  });
  return route.fulfill({json: []});
}

const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const run = (page, method, ...args) => page.evaluate(([m, a]) => globalThis.fixture[m](...a), [method, args]);
const focused = locator => locator.evaluate(el => globalThis.document.activeElement === el);
const fits = locator => locator.evaluate(el => el.scrollWidth <= el.clientWidth);
const body = page => page.locator("body").innerText();

async function checkQueue(page, state, shot) {
  await run(page, "app");
  await page.getByText("Loading workflows…").waitFor();
  await shot("startup");
  state.registry.resolve();
  await page.getByRole("alert").filter({hasText: "Failed to load"}).waitFor();
  await shot("retry");
  state.registry = null;
  await button(page, "Retry").press("Enter");
  await page.getByText("Loading queue…").waitFor();
  await run(page, "emit", null);
  assert.match(await body(page), /Queue unavailable/);
  assert.doesNotMatch(await body(page), /No runs/);
  await shot("offline");
  await button(page, "Dashboard").click();
  assert.doesNotMatch(await body(page), /No runs|all clear|100%/);
  await shot("overview");
  const empty = {entries: [], workflows: ["ocr"], wfCounts: {ocr: 0}, failureCounts: {}};
  await run(page, "emit", empty);
  assert.match(await body(page), /No runs on/);
  assert.doesNotMatch(await body(page), /all clear|100%/);
  const entries = ["sample-a", "sample-b"].map((id, i) => ({
    id, runId: id + "-attempt", workflow: "ocr", timestamp: new Date(i * 1000).toISOString(), status: "done",
  }));
  const full = {...empty, entries, wfCounts: {ocr: 2}};
  await run(page, "emit", full);
  assert.match(await body(page), /100%/);
  await run(page, "emit", null);
  assert.doesNotMatch(await body(page), /100%/);
  await shot("retained");
  await button(page, "Previous day").click();
  await page.getByText("Loading overview…").waitFor();
  assert.equal(await page.locator("tbody tr").count(), 0);
  await run(page, "emit", full);
  await page.locator("tbody tr").press("Enter");
  await checkRows(page, state, shot, full, empty);
}

async function checkRows(page, state, shot, full, empty) {
  const rows = page.locator("[data-queue-entry-id]");
  await rows.first().press("Enter");
  await rows.first().press("ArrowDown");
  await page.waitForFunction(() => globalThis.document.activeElement?.matches('[data-queue-entry-id][aria-pressed="true"]'));
  assert.ok(await focused(rows.last()));
  await run(page, "emit", null, "logs");
  await page.getByText(/History disconnected/).waitFor();
  await run(page, "emit", null);
  assert.equal(await rows.count(), 2);
  await shot("queue");
  const rerun = rows.first().getByRole("button", {name: "Rerun"});
  await rerun.press("Enter");
  await page.getByRole("dialog").waitFor();
  await page.getByText("Synthetic source unavailable").waitFor();
  assert.equal(state.source.runId, "sample-b-attempt");
  assert.equal(await rows.last().getAttribute("aria-pressed"), "true");
  await shot("rerun");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({state: "detached"});
  await run(page, "emit", full);
  await button(page, "Queue options").press("Enter");
  await button(page, /0 Failed/i).press("Enter");
  await page.keyboard.press("Escape");
  await button(page, "Clear filter").press("Enter");
  await rows.last().waitFor();
  await run(page, "emit", empty);
  await page.getByText("No runs on this day").waitFor();
}

async function checkKeyboard(page, shot) {
  const entries = Array.from({length: 81}, (_, i) => ({
    workflow: "ocr", id: "row-" + i, runId: "attempt-" + i, status: "done", timestamp: new Date(i * 1000).toISOString(),
  }));
  const publish = list => run(page, "emit", {entries: list, workflows: ["ocr"], wfCounts: {ocr: list.length}, failureCounts: {}});
  const rows = page.locator("[data-queue-entry-id]");
  await publish(entries.slice(0, 80));
  assert.equal(await rows.count(), 80);
  await rows.last().press("Enter");
  await publish(entries);
  await page.locator('[data-queue-entry-id="row-0"]:focus').waitFor();
  assert.ok(await rows.count() < 60);
  await page.keyboard.press("ArrowUp");
  await page.locator('[data-queue-entry-id="row-1"]:focus').waitFor();
  await publish(entries.slice(0, 80));
  await page.locator('[data-queue-entry-id="row-1"]:focus').waitFor();
  await button(page, "Log category: All").press("Enter");
  await page.getByRole("menu").waitFor();
  const route = page.url();
  for (const key of ["]", "Control+j", "ArrowDown"]) await page.keyboard.press(key);
  assert.equal(page.url(), route);
  assert.equal(await page.locator("#terminal-drawer").getAttribute("aria-hidden"), "true");
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({state: "detached"});
  const viewport = page.viewportSize();
  await page.setViewportSize({width: 683, height: 384});
  await page.getByRole("separator", {name: "Resize queue"}).press("Home");
  assert.ok((await page.locator(".relay-queue-body").boundingBox()).width >= 180);
  await button(page, "Queue options").press("Enter");
  const remove = button(page, /Delete all 80 queue entries/);
  await remove.focus();
  const options = page.getByRole("dialog", {name: "Queue options"});
  await page.waitForFunction(() => globalThis.document.querySelector(".relay-options")?.scrollTop > 0);
  const rect = await options.boundingBox();
  assert.ok(rect.y + rect.height <= 384);
  await shot("zoom-options");
  await remove.press("Enter");
  await button(page, "Cancel").waitFor();
  await page.keyboard.press("Escape");
  await page.locator('.relay-options button[aria-label^="Delete all"]:focus').waitFor();
  await page.keyboard.press("Escape");
  await options.waitFor({state: "detached"});
  await page.setViewportSize(viewport);
  const parent = {...entries[0], step: "approved", data: {archetype: "preview", mode: "prepare", pdfOriginalName: "pile.pdf"}};
  await publish([parent, ...entries.slice(1, 3).map(entry => ({...entry, parentRunId: parent.runId}))]);
  const group = button(page, /pile.pdf - 2 of 2 done/);
  await group.press("Enter");
  await page.locator('[aria-label="Back to queue"]:focus').waitFor();
  assert.ok(await fits(page.locator(".dashboard-queue-column")));
  await shot("batch");
  await page.keyboard.press("Enter");
  await page.locator("[data-queue-group-id]:focus").waitFor();
  await publish([]);
}

async function checkSettings(page, state, shot) {
  const rail = await page.locator(".workspace-rail").boundingBox();
  await button(page, "Collapse sidebar").press("Enter");
  await button(page, "Settings").press("Enter");
  const nav = await page.locator(".settings-panel-nav").boundingBox();
  assert.equal(nav.width, rail.width);
  const name = page.locator("#operator-timekeeper-name");
  await name.fill("Fixture Operator");
  assert.ok(await fits(page.locator(".settings-content")));
  await shot("settings");
  const viewport = page.viewportSize();
  await page.setViewportSize({width: 680, height: 620});
  assert.ok(await fits(page.locator(".settings-content")));
  assert.equal((await page.locator(".settings-panel-nav").boundingBox()).width, 680);
  await shot("settings-compact");
  await page.setViewportSize(viewport);
  await button(page, "Discard changes").press("Enter");
  assert.equal(await name.inputValue(), "");
  await page.getByLabel("Search settings").fill("Timekeeper");
  await page.keyboard.press("Enter");
  assert.ok(await focused(name));
  await button(page, "Clear search").click();
  await button(page, "Account").click();
  await page.getByText("Reading account settings…").waitFor();
  assert.ok(await button(page, "Save account").isDisabled());
  assert.doesNotMatch(await body(page), /Saved on this PC/);
  await shot("pending");
  state.account.resolve();
  await page.getByRole("alert").filter({hasText: "Account unavailable"}).waitFor();
  await shot("unavailable");
  state.account = null;
  await button(page, "General").click();
  await button(page, "Account").click();
  await page.getByText("Saved in Windows Credential Manager").waitFor();
  await button(page, "Show password").press("Enter");
  assert.equal(await page.locator("#account-password").inputValue(), "");
  assert.equal(await page.locator("#account-password").getAttribute("type"), "text");
  await shot("account");
  await page.setViewportSize({width: 760, height: 620});
  assert.ok(await fits(page.locator(".settings-content")));
  await shot("account-compact");
  await page.setViewportSize(viewport);
  await page.keyboard.press("Escape");
  await page.locator('button[aria-label="Settings"]:focus').waitFor();
  await button(page, "Expand sidebar").press("Enter");
}

async function checkFeedback(page, state, shot) {
  await button(page, "Search history").press("Enter");
  const input = page.getByRole("combobox", {name: "Search HR Automation"});
  const oldRequest = page.waitForRequest("**/api/search?q=older*");
  state.delayed = Promise.withResolvers();
  await input.fill("older");
  await oldRequest;
  await input.fill("settings");
  state.delayed.resolve();
  await input.press("ArrowDown");
  await page.getByRole("alert").filter({hasText: "Run history is unavailable"}).waitFor();
  assert.ok(await input.evaluate(el => globalThis.document.getElementById(el.getAttribute("aria-activedescendant"))?.textContent.includes("Settings")));
  assert.doesNotMatch(await body(page), /Obsolete result/);
  await shot("search");
  await button(page, "Actions").click();
  assert.ok(await focused(input));
  await input.press("Escape");
  assert.equal(await input.inputValue(), "");
  await input.press("Escape");
  await page.locator("#history-search:focus").waitFor();
  await page.locator(".notice-bell").press("Enter");
  await button(page, "Unread").press("Enter");
  await page.locator(".notice-action button").last().focus();
  assert.ok(await fits(page.locator(".notice-popover-scroll")));
  await shot("inbox");
  const viewport = page.viewportSize();
  await page.setViewportSize({width: 380, height: 620});
  await shot("inbox-compact");
  assert.ok(await fits(page.locator(".notice-popover")));
  await page.setViewportSize(viewport);
  await page.keyboard.press("Enter");
  await page.locator(".notice-row").waitFor({state: "detached"});
  assert.ok(await focused(page.locator(".notice-popover")));
  await page.keyboard.press("Escape");
  await page.evaluate(() => globalThis.fixture.toast.error("Fixture failed", {
    description: "Check log details", action: {label: "Open", onClick: () => { globalThis.clicked = true; }},
  }));
  const notice = page.locator("[data-slot=toast]");
  await notice.focus();
  const tree = await notice.ariaSnapshot();
  for (const phrase of ["Fixture failed", "Check log details", 'button "Open"', 'button "Dismiss notification"']) assert.ok(tree.includes(phrase));
  await shot("toast");
  await notice.getByRole("button", {name: "Open"}).press("Enter");
  assert.ok(await page.evaluate(() => globalThis.clicked));
  await notice.waitFor({state: "detached"});
  for (const key of ["Enter", "Space", "Escape"]) {
    await page.evaluate(() => globalThis.fixture.toast.loading("Pending"));
    await notice.press(key);
    await notice.waitFor({state: "detached"});
  }
}

async function checkLogs(page, width, shot) {
  await run(page, "logs", width);
  const tabs = page.getByRole("tab");
  await tabs.first().press("ArrowRight");
  assert.ok(await focused(tabs.nth(1)));
  assert.equal(await page.locator('[role="tab"][tabindex="0"]').count(), 1);
  await page.keyboard.press("End");
  assert.ok(await focused(tabs.last()));
  assert.equal(await page.getByRole("tabpanel").getAttribute("aria-labelledby"), await tabs.last().getAttribute("id"));
  await page.keyboard.press("ArrowRight");
  assert.ok(await focused(tabs.first()));
  const stages = page.locator(".relay-stage");
  for (const stage of [stages.first(), stages.last()]) {
    await stage.focus();
    const card = page.locator(".relay-stage-tooltip");
    await card.waitFor();
    const rect = await card.boundingBox();
    const trigger = await stage.boundingBox();
    assert.ok(rect.y >= trigger.y + trigger.height && rect.x >= 0 && rect.x + rect.width <= width);
    assert.ok(rect.y + rect.height <= page.viewportSize().height);
    await shot(trigger.x < 40 ? "stage" : "end");
    await page.keyboard.press("Escape");
    await card.waitFor({state: "detached"});
  }
  await shot("colors");
  await button(page, "Log category: All").press("Enter");
  await page.getByRole("menuitem", {name: "Fill"}).press("Enter");
  await button(page, "Search logs").press("Enter");
  await page.getByLabel("Filter log lines").fill("sample");
  await shot("logs");
  await page.keyboard.press("Escape");
  assert.ok(await focused(button(page, "Search logs")));
}

async function checkReview(page, width, shot) {
  await run(page, "review", width, "pile", 2);
  await page.locator("img").first().waitFor();
  const layout = page.locator(".prep-columns");
  assert.equal(await layout.count(), 2);
  for (const grid of await layout.all()) assert.ok(await fits(grid));
  assert.ok(await fits(page.locator(".relay-detail > div")));
  assert.equal(await page.locator(".prep-sticky").evaluate(el => globalThis.getComputedStyle(el).position), width > 900 ? "sticky" : "static");
  await shot("multi");
  await page.getByRole("checkbox").last().focus();
  await page.keyboard.press("Space");
  assert.ok(await button(page, "Approve 1 record").isVisible());
  await shot("record");
  await button(page, "Mark as blank").focus();
  await shot("blank");
  await button(page, "Retry page").focus();
  await shot("retry-page");
  await button(page, "Mark as blank").press("Enter");
  await button(page, "Mark as blank").waitFor({state: "detached"});
  await page.getByText(/Page 3 in pile/).waitFor();
  assert.doesNotMatch(await body(page), /Page 3 of 2/);
  assert.ok(await fits(page.locator(".prep-pages")));
  await run(page, "review", width, "good", 1);
  await page.getByText(/Page 1 of 1 in pile/i).waitFor();
  await page.locator('button[aria-label="Approve 1 record"]:enabled').waitFor();
  await run(page, "review", width, "broken", 1);
  await page.getByRole("status").filter({hasText: "PDF preview unavailable"}).waitFor();
  assert.ok(await button(page, "Approve 1 record").isDisabled());
  await shot("failed");
  await run(page, "person", width);
  assert.ok(await fits(layout));
  await page.getByText("Section B — page 2").waitFor();
  await shot("person");
}

async function check(browser, html, width, height, theme) {
  const page = await browser.newPage({viewport: {width, height}, reducedMotion: width < 1200 ? "reduce" : "no-preference", serviceWorkers: "block"});
  page.setDefaultTimeout(5000);
  const state = {html, writes: [], registry: Promise.withResolvers(), account: Promise.withResolvers()};
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => respond(route, state));
  await page.goto("http://fixture.invalid/?wf=ocr");
  state.settings = await page.evaluate(value => {
    globalThis.document.documentElement.dataset.demoTheme = value;
    globalThis.document.documentElement.classList.toggle("dark", value === "dark");
    return globalThis.fixture.settings;
  }, theme);
  const shot = name => page.screenshot({path: join(shots, theme + "-" + width + "-" + name + ".png"), animations: "disabled"});
  await checkQueue(page, state, shot);
  await checkKeyboard(page, shot);
  await checkSettings(page, state, shot);
  await checkFeedback(page, state, shot);
  const start = button(page, "Start run: OCR");
  await start.press("Enter");
  await page.getByRole("dialog").waitFor();
  await shot("launch");
  await page.keyboard.press("Escape");
  await page.locator(".workflow-rail-start:focus").waitFor();
  await run(page, "upload");
  await page.getByRole("dialog").waitFor();
  assert.ok(await button(page, "Run").isDisabled());
  await shot("reupload");
  await page.locator('input[type="file"]').setInputFiles({name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from("test")});
  await page.getByRole("alert").filter({hasText: "Form type unavailable"}).waitFor();
  assert.ok(await button(page, "Run").isDisabled());
  await page.setViewportSize({width: 380, height: 420});
  await button(page, "Cancel").focus();
  assert.ok(await fits(page.getByRole("dialog")));
  await shot("reupload-compact");
  await page.setViewportSize({width, height});
  const panel = width < 1200 ? 376 : 920;
  await checkLogs(page, panel, shot);
  await checkReview(page, panel, shot);
  await run(page, "crash");
  await page.getByRole("alert").filter({hasText: "Synthetic render error"}).waitFor();
  await shot("crash");
  assert.deepEqual(state.writes, []);
  assert.deepEqual(errors, []);
  await page.close();
  log(theme, width, height, "passed");
}

const html = await fixtureHtml();
const browser = await chromium.launch();
log(shots);
try {
  for (const theme of ["light", "dark"]) {
    await check(browser, html, 1024, 720, theme);
    await check(browser, html, 1366, 768, theme);
  }
} finally {
  await browser.close();
}
