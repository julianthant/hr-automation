import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { buildHost } from "./build-host.mjs";
import { buildStagedBundle } from "../tooling/desktop/build.mjs";
import { copyRuntime, inventory } from "../tooling/desktop/runtime.mjs";
import { checkChromiumVersion } from "../src/infra/browser/chromium.ts";

const version = readFileSync(".nvmrc", "utf8").trim();
if (process.platform !== "win32" || process.arch !== "x64" || process.versions.node !== version) {
  throw Error("Use x64 Windows and x64 Node " + version + ".");
}
await checkChromiumVersion(process.cwd());
const folder = resolve(process.argv[2] ?? "dist/HR Automation");
mkdirSync("dist", { recursive: true });
try {
  mkdirSync(folder);
} catch (error) {
  throw Error("Choose a new staging folder with an existing parent. Refusing to overwrite " + folder, { cause: error });
}
const inputs = copyRuntime(folder);
await build({
  configFile: "vite.dashboard.config.ts",
  build: { outDir: join(folder, "dist/dashboard"), emptyOutDir: false, copyPublicDir: false },
});
for (const name of ["server", "worker"]) await buildStagedBundle(name, join(folder, "dist/desktop"));
await buildHost(folder, true);
for (const file of ["HR.ico", "startup-mark.png"]) unlinkSync(join(folder, file));
const { manifest, count, bytes } = inventory(folder, [
  ...inputs, "versions.json", "dist/dashboard/index.html", "dist/desktop/server.mjs", "dist/desktop/worker.mjs",
  "HRAutomation.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
  "WebView2Loader.dll", "LICENSE.txt", "NOTICE.txt",
]);
writeFileSync(join(folder, "runtime.tsv"), manifest, { flag: "wx" });
console.log("Staged", folder, count, "files,", bytes, "bytes");
