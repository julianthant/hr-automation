import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { buildHost } from "./build-host.mjs";
import { buildStagedBundle } from "../tooling/desktop/build.mjs";
import { copyRuntime, releaseInventory } from "../tooling/desktop/runtime.mjs";
import { checkChromiumVersion } from "@hr-automation/browser/chromium";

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
copyRuntime(folder);
await build({
  configFile: "apps/dashboard/vite.config.ts",
  define: { __HRAUTO_STAGED__: "true" },
  build: { outDir: join(folder, "dist/dashboard"), emptyOutDir: false, copyPublicDir: false },
});
for (const name of ["server", "worker", "migrate"]) await buildStagedBundle(name, join(folder, "dist/desktop"));
await buildHost(folder, true);
for (const file of ["HR.ico", "startup-mark.png"]) unlinkSync(join(folder, file));
const { manifest, count, bytes } = releaseInventory(folder);
writeFileSync(join(folder, "runtime.tsv"), manifest, { flag: "wx" });
console.log("Staged", folder, count, "files,", bytes, "bytes");
