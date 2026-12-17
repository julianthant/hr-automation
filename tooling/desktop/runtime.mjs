import { createHash } from "node:crypto";
import { copyFileSync, constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const play = ["index.js", "index.mjs", "LICENSE", "NOTICE", "ThirdPartyNotices.txt"];
const pdfModules = "pdf-to-img/node_modules/";
const packages = {
  playwright: play,
  "playwright-core": [...play, "browsers.json", "lib/bootstrap.js", "lib/coreBundle.js", "lib/utilsBundle.js",
    "lib/utilsBundle.js.LICENSE", "lib/server/chromium/appIcon.png"],
  "pdf-to-img": ["dist/index.js", "dist/parseInput.js", "LICENSE"],
  [pdfModules + "pdfjs-dist"]: ["legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs", "LICENSE",
    "iccs/CGATS001Compat-v2-micro.icc", "iccs/LICENSE", "wasm/jbig2.wasm", "wasm/openjpeg.wasm",
    "wasm/openjpeg_nowasm_fallback.js", "wasm/qcms_bg.wasm"],
  [pdfModules + "@napi-rs/canvas"]: ["index.js", "geometry.js", "load-image.js", "js-binding.js", "LICENSE"],
  [pdfModules + "@napi-rs/canvas-win32-x64-msvc"]: ["skia.win32-x64-msvc.node", "icudtl.dat"],
  "@napi-rs/keyring": ["index.js", "LICENSE"],
  "@napi-rs/keyring-win32-x64-msvc": ["keyring.win32-x64-msvc.node", "LICENSE.third-party.md"],
  heic2any: ["dist/heic2any.min.js", "LICENSE.md"],
};

function pdfAssets(path) {
  const files = [];
  for (const dir of ["cmaps", "standard_fonts", "wasm"]) {
    for (const name of readdirSync(join(path, dir))) {
      if (/^LICENSE(?:_\w+)?$/.test(name) || (dir === "cmaps" && /^[\w-]+\.bcmap$/.test(name)) ||
          (dir === "standard_fonts" && /^(Foxit\w+\.pfb|LiberationSans-[A-Za-z]+\.ttf)$/.test(name))) {
        files.push(dir + "/" + name);
      }
    }
  }
  if (files.length !== 191) throw Error("Incomplete PDF.js fonts, CMaps or notices. Run npm ci and check the lockfile.");
  return files;
}

export function copyRuntimeFile(source, folder, name) {
  const stat = lstatSync(source, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size || relative(realpathSync(source), resolve(source))) {
    throw Error("Missing or linked runtime input " + name + ". Check x64 Node and run npm ci including optional dependencies.");
  }
  const target = join(folder, name);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target, constants.COPYFILE_EXCL);
}

export function copyRuntime(folder) {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const modules = {};
  function copy(source, name = source) {
    copyRuntimeFile(source, folder, name);
  }
  for (const [pkg, files] of Object.entries(packages)) {
    const root = "node_modules/" + pkg;
    const version = lock.packages[root]?.version;
    const manifest = root + "/package.json";
    copy(manifest);
    if (!version || JSON.parse(readFileSync(manifest, "utf8")).version !== version) {
      throw Error("Runtime version mismatch for " + pkg + ". Run npm ci.");
    }
    modules[pkg] = version;
    const extra = pkg.endsWith("/pdfjs-dist") ? pdfAssets(root) : [];
    for (const file of [...files, ...extra]) {
      copy(root + "/" + file);
    }
  }
  copy(process.execPath, "node.exe");
  copy(join(dirname(process.execPath), "LICENSE"), "Node-LICENSE.txt");
  copy("packages/operations/src/capture/mobile.html");
  copy("src/dashboard/public/favicon.svg", "dist/dashboard/favicon.svg");
  writeFileSync(join(folder, "versions.json"), JSON.stringify({ node: process.version, modules }, null, 2));
}

function checkName(name) {
  if (/(^|\/)(?:\.|private\b|credentials?\b|profiles?\b|data\b|config\b|tests?\b|fixtures?\b|installation\.txt|tsx\b|vite\b|duo-autopilot\b|settings\b|rosters?\b|logs?\b|screenshots?\b|tracker\b|browser\b|cookies\b|secrets?\b)|\.(test|spec)\.|\.(?:map|csv|xlsx?|jsonl|sqlite|db|pdf|docx?|heic|pem|key|pfx|env)$/i.test(name)) {
    throw Error("Forbidden runtime file " + name);
  }
}

const forbidden = [
  /private[/\\]+values\.json|(?:name|id|ucsd|ssn|email):[a-f0-9]{16}|tests[/\\]+fixtures|offline-(?:values|loader|elections)|MissingPrivateDataError/i,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|[a-z0-9._%+-]@ucsd\.edu\b|\b\d{3}-\d{2}-\d{4}\b/i,
  /(?:UCPATH_(?:USER_ID|PASSWORD)|TIMEKEEPER_NAME|ONBOARDING_ROSTER_URL|HRAUTO_DASHBOARD_LAN_PASSWORD|(?:GEMINI|GOOGLE|GROQ|MISTRAL|OPEN_ROUTER|SAMBANOVA|OPENAI)_API_KEY\d*)["']?\s*[:=]\s*["'][^"']+["']/i,
  /[a-z]:[/\\]+Users[/\\]+[^/\\\s]+[/\\]|\/Users\/[^/\s]+\/|Employee Action History Report  7-8-26|RRSS June 2026 OT Elections Tracker/i,
  /test-timekeeper|Synthetic Operator|HRAUTO_RELEASE_CANARY_|"privateKey"\s*:\s*"[^"]+"/i,
  /(?:^|[\r\n])\s*(?:export\s+)?(?:UCPATH_(?:USER_ID|PASSWORD)|TIMEKEEPER_NAME|ONBOARDING_ROSTER_URL|HRAUTO_DASHBOARD_LAN_PASSWORD|[A-Z_]+_API_KEY\d*)\s*=\s*[^\s#]/i,
];

function checkContents(name, bytes) {
  if (!bytes.length) throw Error("Empty runtime file " + name);
  const host = name === "HRAutomation.exe" || name === "Migrate.exe";
  if (/\.(?:[cm]?js|html|css|svg|json|txt|md)$/i.test(name) || host) {
    const bodies = host
      ? [bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le"), bytes.toString("latin1")]
      : [bytes.toString("utf8")];
    if (bodies.some(body => forbidden.some(pattern => pattern.test(body)))) throw Error("Private or test content in " + name);
  }
}

function* runtimeFiles(folder, prefix = "") {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = prefix + entry.name;
    checkName(path);
    if (entry.isDirectory()) yield* runtimeFiles(join(folder, entry.name), path + "/");
    else if (entry.isFile()) yield path;
    else throw Error("Linked or invalid runtime file " + path);
  }
}

export function inventory(folder, expected, verify = false) {
  const rows = [];
  let size = 0;
  const required = expected && new Set(expected);
  for (const path of [...runtimeFiles(folder)].sort()) {
    if (path === "runtime.tsv" && (!required || verify)) continue;
    if (required && !required.delete(path)) throw Error("Unexpected staged file " + path);
    const bytes = readFileSync(join(folder, path));
    checkContents(path, bytes);
    rows.push([createHash("sha256").update(bytes).digest("hex"), bytes.length, path].join("\t"));
    size += bytes.length;
  }
  if (required?.size) throw Error("Missing staged files: " + [...required].join(", "));
  const manifest = rows.join("\n") + "\n";
  return { manifest, count: rows.length + 1, bytes: size + Buffer.byteLength(manifest) };
}

export function releaseInventory(folder, verify = false) {
  const expected = [
    "Migrate.exe", "dist/desktop/migrate.mjs",
    "versions.json", "dist/dashboard/index.html", "dist/dashboard/favicon.svg", "dist/desktop/server.mjs", "dist/desktop/worker.mjs",
    "HRAutomation.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll", "LICENSE.txt", "NOTICE.txt", "node.exe", "Node-LICENSE.txt", "packages/operations/src/capture/mobile.html",
  ];
  for (const [pkg, files] of Object.entries(packages)) {
    for (const file of ["package.json", ...files]) expected.push("node_modules/" + pkg + "/" + file);
  }
  const prefix = "node_modules/" + pdfModules + "pdfjs-dist/";
  const extras = [...runtimeFiles(folder)].filter(file => file.startsWith(prefix) && !expected.includes(file));
  const names = extras.map(file => file.slice(prefix.length)).sort().join("\n");
  if (createHash("sha256").update(names).digest("hex") !== "837e80c20b6da8f63bb2a92ba64e287bfcf5fe352c3957cfe809f91989d4b684") {
    throw Error("Incomplete or unexpected PDF.js fonts, CMaps or notices. Restore the complete application.");
  }
  return inventory(folder, [...expected, ...extras], verify);
}
