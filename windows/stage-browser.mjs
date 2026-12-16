import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { browserRoot, checkChromiumVersion, chromiumFolder, verifyChromium } from "../src/infra/browser/chromium.ts";
import { copyRuntimeFile } from "../tooling/desktop/runtime.mjs";

if (process.platform !== "win32" || process.arch !== "x64") throw Error("Use x64 Windows and x64 Node.");
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
for (const name of ["playwright", "playwright-core"]) {
  const key = "node_modules/" + name;
  if (lock.packages[key].version !== JSON.parse(readFileSync(key + "/package.json", "utf8")).version) {
    throw Error("Run npm ci to restore the locked " + name + " version.");
  }
}
await checkChromiumVersion(process.cwd());
const root = resolve(process.argv[2] ?? browserRoot(resolve("dist/HR Automation")));
const revision = join(root, chromiumFolder);
const target = join(revision, "chrome-win64");
const reuse = existsSync(revision);
if (!reuse) {
  const source = dirname(chromium.executablePath());
  const { files } = await verifyChromium(source);
  mkdirSync(root, { recursive: true });
  mkdirSync(revision);
  for (const file of files) copyRuntimeFile(join(source, file), target, file);
}
const { files, bytes } = await verifyChromium(target);
console.log(reuse ? "Reused" : "Prepared", revision, files.length, "files,", bytes, "bytes");
