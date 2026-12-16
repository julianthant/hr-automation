import { build } from "esbuild";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { relative, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "../..");
const result = await build({
  absWorkingDir: root,
  entryPoints: ["src/cli.ts"],
  bundle: true, platform: "node", target: "node26", format: "esm",
  packages: "external", keepNames: true, write: false,
  banner: { js: 'import { fileURLToPath as desktopPath } from "node:url";' },
  plugins: [{
    name: "desktop-module-paths",
    setup(builder) {
      builder.onResolve({filter: /^@hr-automation\//}, ({ path }) => ({
        path: fileURLToPath(import.meta.resolve(path)),
      }));
      builder.onLoad({filter:/\.ts$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        if (!source.includes("import.meta.")) return { contents: source, loader: "ts" };
        const toURL = file => {
          const rel = relative(resolve(root, "dist/desktop"), file).replaceAll("\\","/");
          return "new URL(" + JSON.stringify(rel) + ", import.meta.url)";
        };
        const contents = source.replace(/\bimport\.meta\.(url|dirname|filename)\b/g, (_, key) =>
          key === "url" ? toURL(path) + ".href" : "desktopPath(" + toURL(key === "dirname" ? dirname(path) : path) + ")");
        return { contents, loader:"ts" };
      });
    },
  }],
});
const out = resolve(root, "dist/desktop/server.mjs");
await mkdir(dirname(out), {recursive:true});
const tmp = out + "." + process.pid + ".tmp";
await writeFile(tmp, result.outputFiles[0].contents);
await rename(tmp, out);
console.log("Built desktop server", result.outputFiles[0].contents.length, "bytes");
