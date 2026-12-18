import assert from "node:assert/strict";

export async function measureQueue(page, totalRows) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  async function taskTime() {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find(item => item.name === "TaskDuration").value * 1000;
  }
  const start = await taskTime();
  const timing = await page.evaluate(async () => {
    const { document, requestAnimationFrame } = globalThis;
    const body = document.querySelector(".relay-queue-body");
    const frame = () => new Promise(requestAnimationFrame);
    const intervals = [];
    const from = body.scrollTop;
    let last = await frame();
    for (let i = 0; i < 120; i++) {
      body.scrollTop += 60;
      const next = await frame();
      intervals.push(next - last);
      last = next;
    }
    const moved = body.scrollTop - from;
    intervals.sort((a, b) => a - b);
    return {
      moved, mounted: document.querySelectorAll("[data-queue-entry-id]").length,
      medianFrameMs: Math.round(intervals[59]), p95FrameMs: Math.round(intervals[113]),
      over33ms: intervals.filter(time => time > 33.33).length,
    };
  });
  const end = await taskTime();
  assert.ok(timing.moved > 0 && timing.mounted > 0 && timing.mounted < 60);
  await page.waitForTimeout(500);
  const idleStart = await taskTime();
  const wallStart = performance.now();
  await page.waitForTimeout(4000);
  const idleEnd = await taskTime();
  const idleTaskMsPerSecond = (idleEnd - idleStart) * 1000 / (performance.now() - wallStart);
  await cdp.detach();
  process.stdout.write(JSON.stringify({
    totalRows, ...timing, scrollTaskMs: Math.round(end - start),
    idleTaskMsPerSecond: Math.round(idleTaskMsPerSecond * 10) / 10,
  }) + "\n");
}
