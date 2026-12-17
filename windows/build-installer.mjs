import { execFileSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { createHash } from "node:crypto";
import {
  createReadStream, createWriteStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { releaseInventory } from "../tooling/desktop/runtime.mjs";
import { browserRoot, checkChromiumVersion, chromiumFolder, verifyChromium } from "../src/infra/browser/chromium.ts";

function local(path) {
  if (!/^[a-z]:\\/i.test(path)) throw Error("Use local Windows build folders.");
  if (dirname(path) !== path) local(dirname(path));
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || relative(realpathSync.native(path), path) || (stat.isFile() && stat.nlink !== 1)) {
    throw Error("Remove links from the release inputs.");
  }
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function compile(work, output, fixture, resources = []) {
  const compiler = join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  const sources = ["Setup", "Storage", "Package", "Integration", "Lifecycle"];
  execFileSync(compiler, [
    "/nologo", "/platform:x64", "/optimize+", "/warnaserror+", "/out:" + output,
    ...(fixture ? ["/target:exe", "/define:FIXTURE"] : ["/target:winexe"]),
    ...resources.map(name => "/resource:" + name + "," + name),
    ...sources.map(name => join(import.meta.dirname, "installer", name + ".cs")),
  ], { cwd: work, stdio: "inherit" });
}

function catalogRows(folder, files, kind) {
  return files.map(name => {
    const file = join(folder, name);
    local(file);
    const bytes = readFileSync(file);
    return { file, row: [digest(bytes), bytes.length, kind, name].join("\t") };
  });
}

async function* contents(rows) {
  for (const { file } of rows) yield* createReadStream(file, { highWaterMark: 1024 * 1024 });
}

export async function buildInstaller(app, browsers, output, fixture = false) {
  if (process.platform !== "win32" || process.arch !== "x64" || process.versions.node !== readFileSync(".nvmrc", "utf8").trim()) {
    throw Error("Use x64 Windows and the pinned Node version.");
  }
  const chrome = join(browsers, chromiumFolder, "chrome-win64");
  for (const path of [app, chrome, dirname(output)]) local(path);
  const { manifest } = releaseInventory(app, true);
  if (readFileSync(join(app, "runtime.tsv"), "utf8") !== manifest) throw Error("Invalid runtime.tsv. Restage the app.");
  if (JSON.parse(readFileSync(join(app, "versions.json"), "utf8")).node !== process.version ||
      digest(readFileSync(join(app, "node.exe"))) !== digest(readFileSync(process.execPath))) {
    throw Error("Restage with the pinned x64 Node runtime.");
  }
  await checkChromiumVersion(app);
  const { files } = await verifyChromium(chrome);
  const names = manifest.trimEnd().split("\n").map(row => row.split("\t")[2]);
  const rows = [...catalogRows(app, [...names, "runtime.tsv"], "app"), ...catalogRows(chrome, files, chromiumFolder)];
  const work = mkdtempSync(join(tmpdir(), "HR compiler "));
  const catalog = rows.map(({ row }) => row).join("\n") + "\n";
  writeFileSync(join(work, "catalog"), catalog, { flag: "wx" });
  const archive = join(work, "payload");
  await pipeline(contents(rows), createGzip({ level: fixture ? 1 : 5 }), createWriteStream(archive, { flags: "wx" }));
  compile(work, "manager", fixture);
  const stamps = ["catalog", "payload", "manager"].map(name => digest(readFileSync(join(work, name))));
  writeFileSync(join(work, "checksums"), stamps.join("\n"), { flag: "wx" });
  mkdirSync(output);
  const exe = join(output, fixture ? "Fixture.exe" : "HR Automation Setup.exe");
  compile(work, exe, fixture, ["catalog", "payload", "manager", "checksums"]);
  for (const name of ["catalog", "payload", "manager", "checksums"]) unlinkSync(join(work, name));
  console.log(exe, rows.length, "files, SHA-256", digest(readFileSync(exe)));
  return exe;
}

if (import.meta.main) {
  const app = resolve(process.argv[2] ?? "dist/HR Automation");
  await buildInstaller(app, resolve(process.argv[3] ?? browserRoot(app)), resolve(process.argv[4] ?? "dist/Installer"));
}
