import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const root = resolve("generated/.desktop-bench");
mkdirSync(root, {recursive:true});
const browser = await chromium.launch();
async function measure(mode) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe,"listening");
  const port = probe.address().port;
  probe.close();
  await once(probe,"close");
  const page = await browser.newPage();
  const metrics = await page.context().newCDPSession(page);
  await metrics.send("Performance.enable");
  async function rendererCpu() {
    const result = await metrics.send("Performance.getMetrics");
    return result.metrics.find(m=>m.name==="TaskDuration").value * 1000;
  }
  const url = "http://127.0.0.1:" + port;
  await page.route("**/*", route => route.request().url().startsWith(url + "/") ? route.continue() : route.abort());
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if(r.url().startsWith(url + "/api/") && !r.ok()) errors.push(r.status()+" "+new URL(r.url()).pathname); });
  const args = mode === "source" ? ["--import","tsx",process.env.HRAUTO_BENCH_SOURCE || "src/cli.ts"] : ["dist/desktop/server.mjs"];
  const env = {...process.env, HRAUTO_TRACKER_DIR:mkdtempSync(root+"/run-"), CAPTURE_NGROK:"0", CAPTURE_NGROK_URL:"", CAPTURE_PUBLIC_URL:""};
  const start = performance.now();
  const probeModule = pathToFileURL(resolve("windows/benchmark-probe.mjs")).href;
  const proc = spawn(process.execPath, ["--env-file=.env","--import",probeModule, ...args,"dashboard","--prod","--no-clean","--host","127.0.0.1","--port",String(port)], {env, windowsHide:true, stdio:["ignore","pipe","pipe","ipc"]});
  async function sample() {
    const reply = once(proc,"message",{signal:AbortSignal.timeout(10000)});
    proc.send("sample");
    return (await reply)[0];
  }
  const exit = once(proc,"exit");
  let listening = false;
  proc.stdout.on("data", b => { if(b.toString().includes("Live dashboard:")) listening = true; });
  proc.stderr.pipe(process.stderr,{end:false});
  try {
    while(!listening){
      if(proc.exitCode!==null || performance.now()-start>180000) throw Error(mode + " failed to start");
      await delay(25);
    }
    const serverMs = Math.round(performance.now()-start);
    await page.goto(url, {waitUntil:"domcontentloaded"});
    await page.getByText("Live",{exact:true}).first().waitFor();
    const liveMs = Math.round(performance.now()-start);
    const ready = await sample();
    const clickStart=performance.now();
    await page.getByText("Work Study",{exact:true}).last().click();
    await page.getByText("Onboarding",{exact:true}).last().click();
    const switchPairMs=Math.round(performance.now()-clickStart);
    await delay(1000);
    const before = await sample();
    const renderBefore = await rendererCpu();
    await delay(6000);
    const after = await sample();
    const rendererTaskMs = Math.round((await rendererCpu())-renderBefore);
    if(errors.length) throw Error(errors.join(", "));
    console.log(JSON.stringify({mode,serverMs,liveMs,switchPairMs,
      startupCpuMs:ready.cpuMs, serverRssMiB:after.rssMiB,
      idleServerCpuMs:after.cpuMs-before.cpuMs,rendererTaskMs}));
  } finally {
    try {
      await page.close();
    } finally {
      if(proc.connected) proc.disconnect();
      if(proc.exitCode===null) proc.kill();
      await exit;
    }
  }
}
try {
  for(const mode of process.argv.slice(2).length ? process.argv.slice(2) : ["source","bundle","bundle","source"]) {
    if(!["source","bundle"].includes(mode))throw Error("Expected source or bundle");
    await measure(mode);
  }
} finally {await browser.close();}
