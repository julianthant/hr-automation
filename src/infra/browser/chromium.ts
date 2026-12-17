import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { desktopPaths } from "@hr-automation/platform/paths";

declare const __HRAUTO_STAGED__: boolean;
declare const __HRAUTO_DESKTOP_DIR__: string;

const revision = "1228";
const version = "149.0.7827.55";
const digest = "287fe3abb807b3cfeb1b046b04e062aeadd417e094612afd464cd31be3c214cd";
const launchDigest = "1956f150a132392ba50dd445bc5784b634f738f5cc05975c34f80aa8557b2835";
export const chromiumFolder = "chromium-" + revision;

export function browserRoot(app: string) {
  return join(dirname(app), "HR Automation Browsers");
}

export async function checkChromiumVersion(app: string) {
  const file = join(app, "node_modules/playwright-core/browsers.json");
  const metadata = JSON.parse(await readFile(file, "utf8")) as {
    browsers?: { name?: string; revision?: string; browserVersion?: string }[];
  };
  const browser = Array.isArray(metadata?.browsers) && metadata.browsers.find(item => item?.name === "chromium");
  if (!browser || browser.revision !== revision || browser.browserVersion !== version) {
    throw new Error(`Playwright requires a different Chromium build. Restage the app and browser together with revision ${revision} (${version}) or update the browser pin.`);
  }
}

async function filesUnder(folder: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await filesUnder(join(folder, entry.name), name + "/"));
    else if (entry.isFile()) files.push(name);
    else throw new Error("Linked or invalid browser asset");
  }
  return files;
}

export async function verifyChromium(folder: string, mode: "full" | "launch" = "full") {
  try {
    if (relative(resolve(folder), await realpath(folder))) throw new Error("Linked browser folder");
    const files = (await filesUnder(folder)).sort();
    if (!files.includes(version + ".manifest") || !files.includes("chrome.exe")) {
      throw new Error("Missing executable or wrong version");
    }
    const tree = createHash("sha256");
    const launch = createHash("sha256");
    let bytes = 0;
    for (const file of files) {
      const path = join(folder, file);
      const size = (await stat(path)).size;
      bytes += size;
      let signature = String(size);
      if (mode === "full" || file === "chrome.exe") {
        const hash = createHash("sha256");
        const stream: AsyncIterable<Buffer> = createReadStream(path, { highWaterMark: 1024 * 1024 });
        for await (const chunk of stream) hash.update(chunk);
        signature = hash.digest("hex");
        tree.update(file + "\t" + signature + "\n");
      }
      launch.update(file + "\t" + (file === "chrome.exe" ? signature : size) + "\n");
    }
    if (launch.digest("hex") !== launchDigest || (mode === "full" && tree.digest("hex") !== digest)) {
      throw new Error("Wrong or incomplete browser contents");
    }
    return { files, bytes };
  } catch (cause) {
    throw new Error(`Missing, damaged or mismatched workflow browser. Restore Chromium ${version} (revision ${revision}) at ${folder} or correct PLAYWRIGHT_BROWSERS_PATH.`, { cause });
  }
}

export function checkSessionDirectory(data: string | undefined, sessionDir?: string, cwd = process.cwd()) {
  if (!data || !isAbsolute(data) || relative(desktopPaths(data).profile, cwd)) {
    throw new Error("Start the packaged worker through HR Automation with a writable desktop profile.");
  }
  if (!sessionDir) return;
  const child = relative(desktopPaths(data).browser, sessionDir);
  if (!child || isAbsolute(child) || /^(?:\.\.|WebView2)(?:[\\/]|$)/i.test(child)) {
    throw new Error("Choose a workflow session directory under the desktop browser data folder, separate from WebView2.");
  }
}

export async function stagedChromium(chromium: { executablePath(): string }, sessionDir?: string) {
  if (typeof __HRAUTO_STAGED__ === "undefined") return {};
  checkSessionDirectory(process.env.HRAUTO_DESKTOP_DATA, sessionDir);
  const app = resolve(__HRAUTO_DESKTOP_DIR__, "../..");
  await checkChromiumVersion(app);
  const folder = process.env.PLAYWRIGHT_BROWSERS_PATH
    ? dirname(chromium.executablePath())
    : join(browserRoot(app), chromiumFolder, "chrome-win64");
  await verifyChromium(folder, "launch");
  return { executablePath: join(folder, "chrome.exe"), channel: "chromium" };
}
