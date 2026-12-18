import { build } from "esbuild";
import { isBuiltin } from "node:module";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { relative, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "../..");
const desktop = resolve(root, "dist/desktop");
const entries = { server: "apps/server/src/cli.ts", worker: "apps/worker/src/main.ts" };

function moduleURL(file) {
  const rel = relative(desktop, file).replaceAll("\\", "/");
  return "new URL(" + JSON.stringify(rel) + ", import.meta.url)";
}

const modulePaths = {
  name: "desktop-module-paths",
  setup(builder) {
    builder.onLoad({ filter: /.*/ }, ({ path }) => {
      const name = relative(root, path).replaceAll("\\", "/");
      if (name.startsWith("node_modules/")) return;
      if (/^(?:apps|src)\/dashboard\//.test(name)) throw new Error("Dashboard source in desktop backend: " + name);
      if (!/^(?:apps|packages)\//.test(name) ||
          /(?:^|\/)(?:__tests__|tests?|fixtures?|private|\.auth|\.tracker|duo-autopilot|\.env(?:\..*)?|settings\.json)(\/|$)|\.(test|spec)\./i.test(name)) {
        throw new Error("Test fixtures are unavailable to desktop bundles");
      }
    });
    builder.onResolve({ filter: /^\./ }, ({ path, importer, resolveDir }) => {
      const owner = file => relative(root, file).replaceAll("\\", "/").match(/^(?:packages|apps)\/[^/]+\//)?.[0];
      const target = owner(resolve(resolveDir, path));
      if (target && owner(importer) !== target && (importer || target.startsWith("packages/"))) throw Error("Use a public workspace export: " + path);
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
    define: { __HRAUTO_DESKTOP_DIR__: "import.meta.dirname", __HRAUTO_BUNDLED__: "true" },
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

export async function buildStagedBundle(name, outputDir) {
  if (!["server", "worker", "migrate"].includes(name)) throw Error("Unknown staged entry");
  const entry = name === "migrate" ? "apps/desktop/src/migrate.ts" : "apps/" + name + "/src/desktop.ts";
  const external = ["playwright", "pdf-to-img", "@napi-rs/keyring"];
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true, platform: "node", target: "node26", format: "esm",
    external, keepNames: true, minify: true, write: false, metafile: true,
    banner: { js: 'import { fileURLToPath as desktopPath } from "node:url"; import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    define: {
      __HRAUTO_DESKTOP_DIR__: "import.meta.dirname",
      __HRAUTO_STAGED__: "true",
      "process.env.HRAUTO_E2E_STUBS": "undefined",
      "process.env.WS_NO_BUFFER_UTIL": "true",
      "process.env.WS_NO_UTF_8_VALIDATE": "true",
    },
    plugins: [modulePaths],
  });
  for (const output of Object.values(result.metafile.outputs)) {
    for (const item of output.imports) {
      if (!isBuiltin(item.path) && !external.includes(item.path)) throw Error("Unpackaged dependency: " + item.path);
    }
    for (const path of Object.keys(output.inputs)) {
      if (!/^(?:apps|packages|node_modules)\//.test(path) || /^(?:packages\/platform\/src\/private-data|packages\/workflows\/src\/e2e\/)/.test(path)) {
        throw Error("Unexpected packaged source: " + path);
      }
    }
  }
  await mkdir(outputDir, { recursive: true });
  await writeFile(resolve(outputDir, name + ".mjs"), result.outputFiles[0].contents, { flag: "wx" });
}

if (import.meta.main) await buildDesktopBundle(process.argv[2]);
