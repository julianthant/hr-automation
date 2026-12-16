import { build } from "esbuild";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { relative, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "../..");
const desktop = resolve(root, "dist/desktop");
const entries = { server: "src/cli.ts", worker: "apps/worker/src/main.ts" };

function moduleURL(file) {
  const rel = relative(desktop, file).replaceAll("\\", "/");
  return "new URL(" + JSON.stringify(rel) + ", import.meta.url)";
}

const modulePaths = {
  name: "desktop-module-paths",
  setup(builder) {
    builder.onLoad({ filter: /[\\/]tests[\\/]fixtures[\\/]/i }, ({ path }) => {
      if (/^tests[\\/]fixtures[\\/]/i.test(relative(root, path))) {
        throw new Error("Test fixtures are unavailable to desktop bundles");
      }
    });
    builder.onResolve({ filter: /^@hr-automation\// }, ({ path }) => ({
      path: fileURLToPath(import.meta.resolve(path)),
    }));
    builder.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      const contents = source.replace(/\bimport\.meta\.(url|dirname|filename)\b/g, (_, key) =>
        key === "url" ? moduleURL(path) + ".href" : "desktopPath(" + moduleURL(key === "dirname" ? dirname(path) : path) + ")");
      return { contents, loader: "ts" };
    });
  },
};

export async function buildDesktopEntry(entry, out) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true, platform: "node", target: "node26", format: "esm",
    packages: "external", keepNames: true, write: false,
    banner: { js: 'import { fileURLToPath as desktopPath } from "node:url";' },
    define: { __HRAUTO_DESKTOP_DIR__: "import.meta.dirname" },
    plugins: [modulePaths],
  });
  await mkdir(dirname(out), { recursive: true });
  const tmp = out + "." + process.pid + ".tmp";
  await writeFile(tmp, result.outputFiles[0].contents);
  await rename(tmp, out);
  return result.outputFiles[0].contents.length;
}

export async function buildDesktopBundle(name, outputDir = desktop) {
  if (!Object.hasOwn(entries, name)) throw new Error("Expected server or worker");
  const size = await buildDesktopEntry(entries[name], resolve(outputDir, name + ".mjs"));
  console.log("Built desktop", name, size, "bytes");
}

if (import.meta.main) await buildDesktopBundle(process.argv[2]);
