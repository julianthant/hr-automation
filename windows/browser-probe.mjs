import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const [expected, mode] = process.argv.slice(2);
const app = dirname(process.execPath);
const { launchBrowser } = await import(pathToFileURL(join(app, "dist/desktop/worker.mjs")));
const args = ["--enable-automation", "--host-resolver-rules=MAP * ~NOTFOUND"];
const data = process.env.HRAUTO_DESKTOP_DATA;
const sessionDir = mode === "persistent" ? join(data, "browser", "synthetic") : undefined;
const launch = () => launchBrowser({ headless: true, args, sessionDir });

if (mode === "mismatch") {
  await assert.rejects(launch(), /Restage the app and browser together/);
} else if (mode === "missing" || mode === "damaged") {
  await assert.rejects(launch(), /Restore Chromium .*revision .*PLAYWRIGHT_BROWSERS_PATH/);
} else {
  const file = join(data, "local page.html");
  writeFileSync(file, '<button onclick="this.textContent=42">Calculate</button>');
  const { browser, context, page } = await launch();
  const instance = context.browser();
  try {
    assert.ok(instance?.isConnected());
    assert.equal(instance.version(), "149.0.7827.55");
    const cdp = await context.newCDPSession(page);
    const { arguments: command } = await cdp.send("Browser.getBrowserCommandLine");
    assert.equal(relative(expected, command[0]), "");
    const userData = command.find(arg => arg.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
    if (sessionDir) assert.equal(relative(sessionDir, userData), "");
    else assert.equal(relative(process.env.TEMP, dirname(userData)), "");
    await context.setOffline(true);
    await page.goto(pathToFileURL(file).href);
    const button = page.getByRole("button");
    assert.equal(await button.innerText(), "Calculate");
    await button.click();
    assert.equal(await button.innerText(), "42");
  } finally {
    try {
      await context.close();
    } finally {
      await browser?.close();
    }
  }
  assert.ok(page.isClosed());
  assert.equal(instance.isConnected(), false);
  if (sessionDir) assert.ok(existsSync(join(sessionDir, "Default")));
  console.log("Offline interaction and shutdown passed", mode, instance.version(), expected);
}
