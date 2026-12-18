import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";

const entry = `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./index.css";
import { MediaLightbox } from "./components/shared/MediaLightbox.js";
import { SchemeHotspot } from "./components/workflow-modifier/SchemeHotspot.js";
import { LogStream } from "./components/log-panel/LogStream.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import { RebuildDemo } from "./components/dev/rebuild-demo/RebuildDemo.js";
import { WorkflowEditorScreen } from "./components/workflow-modifier/WorkflowEditorScreen.js";
import { OcrReviewPane } from "./components/ocr/OcrReviewPane.js";
import { TerminalDrawerProvider, useTerminalDrawer } from "./components/hooks/useTerminalDrawer.js";
import { PdfPagePreview } from "./components/shared/PdfPagePreview.js";

const root = createRoot(document.getElementById("root"));
const render = element => flushSync(() => root.render(element));
const changes = [];
const callbacks = [0, 1].map(id => dirty => changes.push([id, dirty]));
function Drawer() {
  const drawer = useTerminalDrawer();
  return <div ref={drawer.shortcutRef}><button onClick={drawer.toggle}>{String(drawer.open)}</button></div>;
}
function review(id, file) {
  const record = {
    formKind: "oath", sourcePage: 1, rowIndex: 0, employeeId: "12345678",
    employeeSigned: true, officerSigned: true, dateSigned: null, notes: [], warnings: [],
    printedName: "Sample Person", matchState: "matched", selected: true, documentType: "expected",
  };
  const data = { mode: "prepare", formType: "oath", records: JSON.stringify([record]), pdfFileId: file };
  const entry = { id, workflow: "ocr", runId: id, parentRunId: "fixture", status: "running", step: "awaiting-approval", data };
  render(<OcrReviewPane entry={entry} onClose={() => {}} />);
}
window.fixture = {
  changes, review,
  gallery: index => render(<MediaLightbox enableHomeEnd index={index} items={Array.from({length: 50}, (_, i) => i + 1)}
    renderItem={n => <span>{n}</span>} renderThumbnail={n => <span>{n}</span>}
    onIndexChange={window.fixture.gallery} onClose={() => render(null)} />),
  hotspot: text => render(<SchemeHotspot id="sample" fieldLabel="sample" displayText={text}
    modified={false} defaultLabel="Sample" pool={[]} onChange={() => {}} onReset={() => {}} />),
  logs: count => render(<TooltipProvider><div className="flex h-screen">
    <LogStream loading={false} logs={Array.from({ length: count }, (_, i) => ({
      level: "step", message: "Line " + i, workflow: "demo", itemId: "x",
      ts: new Date(1730000000000 + i * 1000).toISOString(), count: 1,
    }))} />
  </div></TooltipProvider>),
  editor: id => render(<WorkflowEditorScreen onDirtyChange={callbacks[id]}
    onBack={() => { if (!changes.at(-1)?.[1]) render(null); }} />),
  demo: () => render(<RebuildDemo />),
  drawer: () => render(<TerminalDrawerProvider><Drawer /></TerminalDrawerProvider>),
  pdf: eager => render(<div style={{paddingTop: "3000px"}}><PdfPagePreview workflow="ocr" parentRunId="far"
    fileId="far" page={1} eagerLoad={eager} /></div>),
  close: () => render(null),
};
`;

async function fixtureHtml() {
  const result = await build({
    configFile: "apps/dashboard/vite.config.ts",
    logLevel: "error",
    plugins: [{
      name: "synthetic-dashboard",
      enforce: "pre",
      load(id) {
        if (id.endsWith("/apps/dashboard/src/main.tsx")) return entry;
      },
    }],
    build: { write: false },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const html = bundle.output.find(file => file.fileName === "index.html").source;
  assert.ok(html.includes("window.fixture"));
  return html;
}

const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const close = page => page.evaluate(() => window.fixture.close());

async function checkDrawer(page) {
  await page.evaluate(() => window.fixture.drawer());
  await button(page, "false").waitFor();
  await page.keyboard.press("Control+j");
  await button(page, "true").waitFor();
  await close(page);
  await page.keyboard.press("Control+j");
  assert.equal(await page.evaluate(() => localStorage.getItem("terminal-drawer-open")), "true");
  await page.evaluate(() => window.fixture.drawer());
  await button(page, "true").click();
  assert.equal(await page.evaluate(() => localStorage.getItem("terminal-drawer-open")), "false");
  await close(page);
}

async function checkLogs(page) {
  const append = count => page.evaluate(n => window.fixture.logs(n), count);
  const tail = () => page.waitForFunction(() => {
    const box = document.querySelector("[data-index]")?.parentElement.parentElement;
    return box?.scrollTop > 0 && box.scrollHeight - box.clientHeight - box.scrollTop < 20;
  });
  await append(120);
  await tail();
  await button(page, "Disable auto-scroll").press("Enter");
  const viewport = page.locator("[data-index]").first().locator("../..");
  await viewport.evaluate(box => { box.scrollTop = 0; });
  await append(160);
  await page.locator('[data-index="0"]').waitFor();
  assert.equal(await viewport.evaluate(box => box.scrollTop), 0);
  await button(page, "Enable auto-scroll").press("Enter");
  await append(200);
  await tail();
  await page.evaluate(() => {
    window.fixture.logs(240);
    window.fixture.close();
  });
}

async function checkGallery(page) {
  await page.evaluate(() => window.fixture.gallery(0));
  const rail = page.getByRole("tablist", { name: "Pages" });
  await page.locator('[role="dialog"] button:focus').waitFor();
  await page.keyboard.press("Shift+Tab");
  assert.ok(await button(page, "Next screenshot").evaluate(node => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await button(page, "Close").evaluate(node => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert.equal(await rail.locator('[tabindex="0"]').count(), 1);
  await page.keyboard.press("ArrowDown");
  await rail.locator('[aria-label="Go to page 2 of 50"]:focus').waitFor();
  await page.keyboard.press("End");
  await rail.getByRole("tab", { name: "Go to page 50 of 50", selected: true }).waitFor();
  assert.ok(await rail.evaluate(node => node.scrollTop > 0));
  await page.keyboard.press("Home");
  await rail.getByRole("tab", { name: "Go to page 1 of 50", selected: true }).waitFor();
  assert.equal(await rail.evaluate(node => node.scrollTop), 0);
  const selected = rail.getByRole("tab", { selected: true });
  assert.equal(await page.getByRole("tabpanel").getAttribute("aria-labelledby"), await selected.getAttribute("id"));
  assert.equal(await selected.getAttribute("aria-controls"), await page.getByRole("tabpanel").getAttribute("id"));
  await page.keyboard.press("Escape");
  await rail.waitFor({ state: "detached" });
}

async function checkPulse(page, theme) {
  const states = await page.evaluate(() => {
    const { hotspot, close } = window.fixture;
    hotspot("first");
    const trigger = document.querySelector('[aria-label="Edit sample"]');
    const pulse = () => trigger.getAnimations().find(animation => animation.effect.getTiming().duration === 420);
    const initial = pulse()?.playState;
    hotspot("second");
    const first = pulse();
    hotspot("third");
    const second = pulse();
    const active = second?.playState;
    close();
    return [initial, first?.playState, active, second?.playState];
  });
  assert.deepEqual(states, theme === "dark"
    ? [undefined, "idle", "running", "idle"]
    : [undefined, undefined, undefined, undefined]);
}

async function checkEditor(page) {
  await page.evaluate(() => window.fixture.editor(0));
  await button(page, "Configure Sample").click();
  const lane = button(page, /Queue row/).first();
  await page.locator(".react-flow__node").first().waitFor();
  await lane.click();
  await page.locator(".react-flow__node.selected").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "Fit").click();
  await page.waitForFunction(() => [...document.querySelectorAll(".react-flow__node")].every(node => node.style.opacity !== "0.4"));
  await lane.click();
  await button(page, "Edit title naming").click();
  await page.getByText("Use file name", { exact: true }).click();
  await page.waitForFunction(() => window.fixture.changes.at(-1)?.[1]);
  await page.getByRole("listbox").waitFor({ state: "detached" });
  await button(page, "Close dialog").click();
  await button(page, "Dashboard").click();
  await button(page, "Save changes").waitFor();
  await page.evaluate(() => window.fixture.editor(1));
  await close(page);
  assert.deepEqual(await page.evaluate(() => window.fixture.changes), [
    [0, false], [0, true], [0, false], [1, true], [1, false],
  ]);
  await page.evaluate(() => window.fixture.editor(0));
  await button(page, "Dashboard").click();
  await page.locator("header").waitFor({ state: "detached" });
}

async function checkReview(page) {
  await page.evaluate(() => window.fixture.pdf(false));
  assert.equal(await page.locator("img").count(), 0);
  await page.evaluate(() => window.fixture.pdf(true));
  await page.waitForFunction(() => document.querySelector("img")?.naturalWidth > 0);
  await close(page);
  await page.evaluate(() => window.fixture.review("first", "ok"));
  const approve = button(page, "Approve 1 record");
  await page.locator('button[aria-label="Approve 1 record"]:enabled').waitFor();
  const field = page.locator('input[value="12345678"]').first();
  await field.fill("12345679");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("oath-prep-edits:first")).edits[0].employeeId);
  assert.equal(await saved(), "12345679");
  await page.locator('input[value="12345679"]').fill("12345670");
  await page.evaluate(() => window.fixture.review("second", "broken"));
  await page.getByText("PDF preview unavailable").waitFor();
  assert.ok(await approve.isDisabled());
  assert.equal(await saved(), "12345670");
  await page.evaluate(() => window.fixture.review("first", "ok"));
  await page.locator('input[value="12345670"]').waitFor();
  await page.locator('button[aria-label="Approve 1 record"]:enabled').waitFor();
  await page.evaluate(() => window.fixture.review("first", "broken"));
  assert.ok(await approve.isDisabled());
  await page.getByText("PDF preview unavailable").waitFor();
  await close(page);
}

async function checkDemo(page, theme) {
  await page.evaluate(value => {
    localStorage.setItem("rebuild-demo.theme", value);
    localStorage.setItem("rebuild-demo.workflow-panel", "icon");
    window.fixture.demo();
  }, theme);
  await page.locator("body[data-demo-theme=" + theme + "]").waitFor();
  const launcher = button(page, /^Workflow Panel/).first();
  await page.locator("html:not([data-demo-theme-switching])").waitFor();
  await page.evaluate(() => {
    window.transitions = [];
    document.addEventListener("transitionrun", event => {
      if (event.target.ariaLabel === "Workflow Panel") window.transitions.push(event.propertyName);
    });
  });
  await launcher.click();
  await page.locator('[aria-current="page"]:focus').waitFor();
  if (theme === "dark") await page.waitForFunction(() => window.transitions.includes("opacity"));
  else assert.deepEqual(await page.evaluate(() => window.transitions), []);
  await page.keyboard.press("Escape");
  assert.ok(await launcher.evaluate(node => node === document.activeElement));
  const start = button(page, "Start a run");
  await start.press("Enter");
  await page.getByRole("dialog", {name: "Start a run"}).waitFor();
  assert.ok(await button(page, "Next").isDisabled());
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Start a run");
  await page.keyboard.press("3");
  await button(page, /Go to the decision/).click();
  await page.locator("[data-demo-decision]:focus").waitFor();
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search query" }).fill("Samuel Ortiz");
  await page.locator("tr").filter({ hasText: "Samuel Ortiz" }).first().click();
  await page.locator('[data-demo-row-id="cd-samuel"][aria-pressed=true]').waitFor();
  await page.keyboard.press("2");
  await button(page, /Open failure/).first().click();
  await page.locator("[data-demo-failure-record]:focus").waitFor();
  const alert = page.locator('[data-ds-toast-state="chip"]').filter({ hasText: "Ping" });
  await alert.waitFor();
  await page.keyboard.press("/");
  await page.locator('input[aria-label="Search query"]:focus').waitFor();
  assert.ok(await alert.locator("button").first().isDisabled());
  await page.keyboard.press("Escape");
  await alert.locator("button").first().click();
  const collapse = button(page, "Collapse this alert to one line");
  assert.ok(await collapse.evaluate(node => node === document.activeElement));
  await collapse.press("Enter");
  assert.ok(await alert.locator("button").first().evaluate(node => node === document.activeElement));
  await alert.locator("button").first().click();
  await button(page, "Open the newest failure").click();
  await page.locator('[data-demo-row-id="ob-packet"][aria-pressed=true]').waitFor();
  await close(page);
}

async function checkPage(browser, html, width, height, theme) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: theme === "light" ? "reduce" : "no-preference" });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => serve(route, html, errors));
  try {
    await page.goto("http://fixture.invalid/");
    await page.evaluate(value => {
      document.documentElement.classList.toggle("dark", value === "dark");
      document.documentElement.dataset.demoTheme = value;
    }, theme);
    await checkDrawer(page);
    await checkLogs(page);
    await checkGallery(page);
    await checkPulse(page, theme);
    await checkEditor(page);
    await checkReview(page);
    await checkDemo(page, theme);
    assert.deepEqual(errors, []);
    console.log(theme, width, height, "lifecycle checks passed");
  } catch (error) {
    console.error(errors);
    throw error;
  } finally {
    await page.close();
  }
}

function serve(route, html, errors) {
  const url = new URL(route.request().url());
  if (route.request().method() === "GET" && url.origin === "http://fixture.invalid") {
    const path = url.pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: html });
    if (path === "/favicon.svg") return route.fulfill({ status: 204 });
    if (path.startsWith("/api/files/")) {
      if (path.includes("/broken/")) return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"/>' });
    }
    const base = { name: "sample", label: "Sample", steps: ["Read", "Check"], systems: [], detailFields: [] };
    const schemeLibrary = { title: [{ id: "pdf-filename", label: "Use file name", description: "Synthetic" }], subtitle: [], trace: [] };
    const responses = {
      "/api/data-bank": { ok: true, bank: null },
      "/api/workflow-design/sample": { ok: true, spec: null },
      "/api/workflow-presentation": { ok: true, workflows: [base] },
      "/api/workflow-presentation/sample": { ok: true, base, effective: base, schemeLibrary, override: null },
      "/api/task-dependencies": { ok: true, children: [] },
    };
    if (responses[path]) return route.fulfill({ json: responses[path] });
  }
  errors.push(route.request().method() + " " + url.pathname);
  return route.abort();
}

const html = await fixtureHtml();
const browser = await chromium.launch();
try {
  await checkPage(browser, html, 1366, 768, "dark");
  await checkPage(browser, html, 1024, 720, "light");
} finally {
  await browser.close();
}
