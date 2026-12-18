import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, it } from "vitest";

const guard = resolve("scripts/check-staged-private-data.mjs");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "staged guard "));
  roots.push(cwd);
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git("init", "--quiet");
  function write(file: string, text: string) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  function stage(files: string[], text = "sample\n") {
    for (const file of files) write(file, text);
    git("add", "-f", "--", ...files);
  }
  function scan(status: number) {
    const result = spawnSync(process.execPath, [guard], { cwd, encoding: "utf8" });
    assert.equal(result.status, status);
    assert.equal(result.stdout, "");
    return result.stderr;
  }
  return { git, write, stage, scan };
}

describe("staged private-data guard", () => {
  it("allows reviewed paths, ordinary source and environment references despite unstaged edits", () => {
    const { stage, write, scan } = fixture();
    stage([
      "data/documents/make-e2e-roster.mjs", "data/rosters/.gitkeep", ".env.example",
      "docs/showcase/demo image.png", "generated/README.md", "generated/schemas/README.md",
      "src/build-tools.ts", "scripts/vendor-list.ts", "notes with spaces.txt",
    ], "password = process.env.VALUE\ntoken = '" + "$" + "{FROM_ENV}'\n");
    write("notes with spaces.txt", "ghp_" + "z".repeat(32));
    assert.equal(scan(0), "");
  });

  it("rejects protected paths even for text and forced additions", () => {
    const { stage, scan } = fixture();
    const paths = [
      "duo-autopilot/service worker.js", "duo-autopilot/credentials/fixture.json",
      "data/rosters/test.csv", "private/sample.txt", ".auth/session", ".tracker/log.jsonl",
      ".env", ".env.example.local", "config/settings.json", "apps/demo/.env.local",
    ];
    stage([...paths, "forms/report.PDF", "docs/showcase-other/screen.jpeg"]);
    const errors = scan(1);
    for (const path of paths) assert.ok(errors.includes(path + ": private path"), path);
    assert.match(errors, /forms\/report.PDF: document file/);
    assert.match(errors, /showcase-other\/screen.jpeg: image outside/);
  });

  it("rejects build, dependency, Python, generated and scratch destinations and compiled artifacts", () => {
    const { stage, scan } = fixture();
    const paths = [
      "generated/schemas/example.json", "generated/.e2e/log", "outputs/report", "tmp/log",
      ".screenshots/trace", "dist/desktop/worker.mjs", "vendor/sample.ts",
      ...["node_modules", "vendor", "dist", "build", ".next", "__pycache__", "venv", ".venv"]
        .map(dir => "app space/" + dir + "/input.ts"),
    ];
    const suffixes = "wasm so dylib dll EXE o a zip tar tar.gz tar.bz2 tgz rar 7z mp4 mov avi mkv mp3 wav flac pyc pyo class";
    const artifacts = suffixes.split(" ").map(ext => "test output/bundle." + ext);
    stage([...paths, ...artifacts], "\0");
    const errors = scan(1);
    for (const path of paths) assert.ok(errors.includes(path + ": generated path"), path);
    for (const path of artifacts) assert.ok(errors.includes(path + ": generated artifact"), path);
  });

  it("checks staged additions without revealing matches or mistaking content for patch headers", () => {
    const { write, stage, scan } = fixture();
    const file = "folder space/staged sample.txt";
    const examples = [
      ["AWS access key", "AKIA" + "Z".repeat(16)],
      ["AWS secret key", "AWS_SECRET_ACCESS_KEY='" + "z".repeat(40) + "'"],
      ["GitHub token", "github_pat_" + "z".repeat(25)],
      ["API key", "sk-" + "z".repeat(20)],
      ["Slack token", "xoxb-" + "z".repeat(12)],
      ["private key block", "-----BEGIN OPENSSH " + "PRIVATE KEY-----"],
      ["connection string with credentials", "mongodb+srv://" + "sample:sample@example.invalid"],
      ["hardcoded credential", "password = process.env.NAME; token = '" + "z".repeat(10) + "'"],
      ["UCSD email address", "fixture@" + "ucsd.edu"],
      ["SSN-shaped number", "000-00-" + "0000"],
    ] as const;
    stage([file], examples.map(([, value]) => "++ " + value).join("\n"));
    write(file, "safe\n");
    const errors = scan(1);
    for (const [label, value] of examples) {
      assert.ok(errors.includes(file + ": " + label), label);
      assert.ok(!errors.includes(value), label);
    }
    assert.ok(!errors.includes("zzzz"));
  });

  it("matches synthetic local tokens from both stores without exposing them", () => {
    const { write, stage, scan } = fixture();
    const email = "sample@example.invalid";
    const id = "12345678";
    write("data/nested/sample.csv", email);
    write(".tracker/sample.jsonl", id);
    stage(["email.txt"], email.toUpperCase());
    stage(["id.txt"], id);
    const errors = scan(1);
    for (const path of ["email.txt", "id.txt"]) assert.ok(errors.includes(path + ": value found in local operator data"));
    assert.ok(!errors.toLowerCase().includes(email) && !errors.includes(id));
  });

  it("checks the destination of a staged rename and ignores deleted content", () => {
    const { git, stage, scan } = fixture();
    stage(["source.txt"]);
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Base");
    git("mv", "source.txt", "archive file.zip");
    assert.match(scan(1), /archive file.zip: generated artifact/);
    git("rm", "-f", "--", "archive file.zip");
    assert.equal(scan(0), "");
  });
});
