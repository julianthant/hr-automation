#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const PRIVATE_PATHS = /^(?:data\/|private\/|config\/settings\.json$|duo-autopilot\/)|(?:^|\/)(?:\.tracker\/|\.auth\/|\.env(?:\.|$))/i;
const ALLOWED_DATA_FILES = new Set(["data/documents/make-e2e-roster.mjs", "data/rosters/.gitkeep", ".env.example"]);
const GENERATED_PATH = /^(?:generated|outputs|tmp)\/|(?:^|\/)(?:node_modules|vendor|dist|build|\.next|__pycache__|\.?venv|\.screenshots)\//i;
const GENERATED_DOCS = new Set(["generated/README.md", "generated/schemas/README.md"]);
const ARTIFACT_FILE = /\.(?:wasm|so|dylib|dll|exe|o|a|zip|tar(?:\.gz|\.bz2)?|tgz|rar|7z|mp4|mov|avi|mkv|mp3|wav|flac|pyc|pyo|class)$/i;
const DOCUMENT_FILE = /\.(pdf|xlsx|xls|docx|heic)$/i;
const IMAGE_FILE = /\.(png|jpe?g)$/i;
const ALWAYS_BLOCKED = [
  [/[A-Za-z0-9._%+-]+@ucsd\.edu/i, "UCSD email address"],
  [/\b\d{3}-\d{2}-\d{4}\b/, "SSN-shaped number"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/(?:aws_secret_access_key|secret_key)["']?\s*[=:]\s*["']?[a-z0-9/+=]{40}/i, "AWS secret key"],
  [/(?:gh[pours]_|github_pat_)[a-zA-Z0-9_]{20,}/, "GitHub token"],
  [/sk-(?:proj-)?[a-zA-Z0-9]{20,}/, "API key"],
  [/xox[bpras]-[0-9a-zA-Z-]{10,}/, "Slack token"],
  [/-----BEGIN\s+(?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED) )?PRIVATE KEY-----/, "private key block"],
  [/(?:mongodb|postgres(?:ql)?|mysql|redis|amqp|smtp)(?:\+[a-z]+)?:\/\/[^:\s]+:[^@\s]+@/i, "connection string with credentials"],
  [/(?:password|secret|token|api_?key|api_secret)["']?\s*[=:]\s*["'](?!\$\{[\w.]+\}["']|(?:process\.env|os\.environ)\.\w+["'])[^"']{8,}["']/i, "hardcoded credential"],
];
const TOKEN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b\d{8}\b/g;

export function findViolations({ addedFiles, addedLines, privateTokens }) {
  const violations = [];
  for (const file of addedFiles) {
    if (PRIVATE_PATHS.test(file) && !ALLOWED_DATA_FILES.has(file)) violations.push(`${file}: private path`);
    else if (GENERATED_PATH.test(file) && !GENERATED_DOCS.has(file)) violations.push(`${file}: generated path`);
    else if (ARTIFACT_FILE.test(file)) violations.push(`${file}: generated artifact`);
    else if (DOCUMENT_FILE.test(file)) violations.push(`${file}: document file`);
    else if (IMAGE_FILE.test(file) && !file.startsWith("docs/showcase/")) violations.push(`${file}: image outside docs/showcase/`);
  }
  for (const { file, line } of addedLines) {
    for (const [pattern, label] of ALWAYS_BLOCKED) {
      if (pattern.test(line)) violations.push(`${file}: ${label}`);
    }
    for (const token of line.match(TOKEN) ?? []) {
      if (privateTokens.has(token.toLowerCase())) violations.push(`${file}: value found in local operator data`);
    }
  }
  return [...new Set(violations)];
}

function readPrivateTokens() {
  const tokens = new Set();
  for (const root of ["data", ".tracker"]) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(jsonl?|csv|txt)$/i.test(entry.name)) continue;
      const text = readFileSync(join(entry.parentPath, entry.name), "utf8");
      for (const token of text.match(TOKEN) ?? []) tokens.add(token.toLowerCase());
    }
  }
  return tokens;
}

function stagedChanges() {
  const diff = (...args) => execFileSync("git", [
    "-c", "core.quotePath=false", "diff", "--cached", "--no-renames", "--diff-filter=ACMT",
    "--no-ext-diff", "--no-textconv", ...args, "--",
  ], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: "pipe" });
  const addedFiles = diff("--name-only", "-z").split("\0").filter(Boolean);
  const addedLines = [];
  let file = "";
  const patch = diff("-U0", "--no-color", "--text", "--no-prefix", "--output-indicator-new=>");
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++ ")) file = line.slice(4).replace(/\t$/, "");
    else if (line.startsWith(">")) addedLines.push({ file, line: line.slice(1) });
  }
  return { addedFiles, addedLines };
}

function selfTest() {
  const privateTokens = new Set(["10987123", "jane.private@gmail.com"]);
  const check = (addedFiles, lines) =>
    findViolations({ addedFiles, addedLines: lines.map((line) => ({ file: "x.ts", line })), privateTokens });
  assert.deepEqual(check(["src/a.ts", "data/rosters/.gitkeep", ".env.example", "docs/showcase/a.png"], ['employeeId: "10123456"']), []);
  assert.deepEqual(check(["data/rosters/real.xlsx"], []), ["data/rosters/real.xlsx: private path"]);
  assert.deepEqual(check([".env"], []), [".env: private path"]);
  assert.deepEqual(check(["duo-autopilot/main.js"], []), ["duo-autopilot/main.js: private path"]);
  assert.deepEqual(check(["dist/desktop/server.mjs"], []), ["dist/desktop/server.mjs: generated path"]);
  assert.deepEqual(check(["output.zip"], []), ["output.zip: generated artifact"]);
  assert.deepEqual(check([], ["ghp_" + "z".repeat(20)]), ["x.ts: GitHub token"]);
  assert.deepEqual(check(["tests/fixtures/form.pdf"], []), ["tests/fixtures/form.pdf: document file"]);
  assert.deepEqual(check(["src/shot.png"], []), ["src/shot.png: image outside docs/showcase/"]);
  assert.deepEqual(check([], ["mail jdoe@" + "ucsd.edu"]), ["x.ts: UCSD email address"]);
  assert.deepEqual(check([], ["ssn 123-45-" + "6789"]), ["x.ts: SSN-shaped number"]);
  assert.deepEqual(check([], ['id: "10987123"', "Jane.Private@gmail.com"]), ["x.ts: value found in local operator data"]);
  console.log("check-staged-private-data: self-test passed");
}

function checkIndex() {
  let violations;
  try {
    violations = findViolations({ ...stagedChanges(), privateTokens: readPrivateTokens() });
  } catch {
    console.error("Commit blocked: could not read the staged diff or local comparison data.");
    process.exit(1);
  }
  if (violations.length > 0) {
    console.error("Commit blocked: staged changes may contain private data, secrets or generated artifacts.");
    for (const v of violations) console.error(`  ${v}`);
    console.error("Remove the flagged material from the index and review the staged changes.");
    process.exit(1);
  }
}

if (process.argv.includes("--self-test")) selfTest();
else checkIndex();
