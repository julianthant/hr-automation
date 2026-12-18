import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { PNG } from "pngjs";

import { Session } from "@hr-automation/browser/session";

const chromiumPresent = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe("captureFullPage occlusion (real DOM)", () => {
  it.skipIf(!chromiumPresent)(
    "rejects an occluded tall scroll container and captures the visible form",
    async (t) => {
      const browser = await chromium.launch({ headless: true });
      t.onTestFinished(async () => {
        await browser.close().catch(() => {});
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

      await page.setContent(`
        <style>
          html,body{margin:0;padding:0;height:100vh;overflow:hidden;background:#fff}
          #catalog{position:absolute;top:0;left:0;width:1280px;height:760px;overflow:auto;z-index:1}
          #catalog .inner{height:8000px;background:rgb(200,30,30)}
          #form{position:absolute;top:0;left:0;width:1280px;height:760px;overflow:auto;z-index:2}
          #form .inner{height:2400px;background:rgb(30,170,30)}
        </style>
        <div id="catalog"><div class="inner"></div></div>
        <div id="form"><div class="inner"></div></div>
      `);

      const dir = await fs.mkdtemp(join(tmpdir(), "capture-occlusion-"));
      t.onTestFinished(async () => {
        await fs.rm(dir, { recursive: true, force: true });
      });
      const base = join(dir, "kuali-form.png");
      const slicePath = (chunk: number | null): string =>
        chunk === null ? base : base.replace(/\.png$/, `-c${String(chunk + 1).padStart(2, "0")}.png`);

      const written = await Session.captureFullPage(page, slicePath, { stitch: true });
      assert.equal(written.length, 1, "stitched into a single image");

      const png = PNG.sync.read(await fs.readFile(written[0]));

      assert.ok(
        png.height < 4000,
        `captured the visible form (~2400px), not the occluded 8000px catalog (got ${png.height}px tall)`,
      );

      for (const frac of [0.1, 0.5, 0.9]) {
        const x = Math.floor(png.width / 2);
        const y = Math.floor(png.height * frac);
        const idx = (png.width * y + x) * 4;
        const r = png.data[idx];
        const g = png.data[idx + 1];
        const b = png.data[idx + 2];
        assert.ok(
          g > 120 && g > r + 40,
          `pixel @${frac} of the stitched image is the visible green form, not the hidden red catalog (rgb ${r},${g},${b})`,
        );
      }
    },
  );
});
