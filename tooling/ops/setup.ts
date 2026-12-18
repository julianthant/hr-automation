import { styleText } from "node:util";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { isMainModule } from "../main-module.js";

export type CheckStatus = "ok" | "warn" | "fail";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  message: string;
  fix?: string;
}

export function checkEnvFile(cwd: string = process.cwd()): CheckResult {
  const envPath = path.join(cwd, ".env");
  if (!existsSync(envPath)) {
    return {
      name: ".env file",
      status: "fail",
      message: "missing .env file",
      fix: "Copy .env.example to .env and fill in UCPATH_USER_ID + UCPATH_PASSWORD.",
    };
  }
  const contents = readFileSync(envPath, "utf-8");
  const required = ["UCPATH_USER_ID", "UCPATH_PASSWORD"];
  const missing = required.filter(
    (key) => !new RegExp(`^\\s*${key}\\s*=`, "m").test(contents),
  );
  if (missing.length > 0) {
    return {
      name: ".env file",
      status: "fail",
      message: `missing keys: ${missing.join(", ")}`,
      fix: "Add the missing keys to .env (see .env.example for format).",
    };
  }
  return {
    name: ".env file",
    status: "ok",
    message: `found at ${envPath} with required keys`,
  };
}

export function checkNodeVersion(
  versionString: string = process.versions.node,
): CheckResult {
  const match = versionString.match(/^(\d+)\./);
  if (!match) {
    return {
      name: "Node.js version",
      status: "fail",
      message: `unrecognized node version: ${versionString}`,
      fix: "Install Node.js 26 or later from https://nodejs.org.",
    };
  }
  const major = Number(match[1]);
  if (major < 26) {
    return {
      name: "Node.js version",
      status: "fail",
      message: "Node.js 26 or later is required (project uses node:sqlite + Node 26 features).",
      fix: "Install Node.js 26 or later from https://nodejs.org.",
    };
  }
  return {
    name: "Node.js version",
    status: "ok",
    message: `node v${versionString}`,
  };
}

export function checkTsx(cwd: string = process.cwd()): CheckResult {
  const localBin = path.join(
    cwd,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsx.cmd" : "tsx",
  );
  if (existsSync(localBin)) {
    return {
      name: "tsx",
      status: "ok",
      message: `found at ${localBin}`,
    };
  }
  try {
    const which = process.platform === "win32" ? "where" : "which";
    const out = execSync(`${which} tsx`, {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out) {
      return {
        name: "tsx",
        status: "ok",
        message: `found on PATH at ${out.split("\n")[0]}`,
      };
    }
  } catch (ignored) { void ignored; }
  return {
    name: "tsx",
    status: "fail",
    message: "tsx not found in node_modules/.bin or on PATH",
    fix: "Run `npm install` to install devDependencies.",
  };
}

export function checkPlaywrightBrowsers(
  homedir: string = os.homedir(),
  envOverride?: string,
): CheckResult {
  const override = envOverride ?? process.env.PLAYWRIGHT_BROWSERS_PATH;
  const candidates: string[] = [];
  if (override) candidates.push(override);
  if (process.platform === "darwin") {
    candidates.push(path.join(homedir, "Library", "Caches", "ms-playwright"));
  } else if (process.platform === "win32") {
    candidates.push(
      path.join(homedir, "AppData", "Local", "ms-playwright"),
    );
  } else {
    candidates.push(path.join(homedir, ".cache", "ms-playwright"));
  }
  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    try {
      const has = readdirSync(dir).some((f) => f.startsWith("chromium-"));
      if (has) {
        return {
          name: "Playwright chromium",
          status: "ok",
          message: `chromium installed in ${dir}`,
        };
      }
    } catch (ignored) { void ignored; }
  }
  return {
    name: "Playwright chromium",
    status: "fail",
    message: "no chromium-* directory found in Playwright cache",
    fix: "Run `npx playwright install chromium` to install the browser.",
  };
}

export function checkDirWritable(
  name: string,
  dir: string,
  fix: string,
): CheckResult {
  try {
    mkdirSync(dir, { recursive: true });
    const testFile = path.join(dir, `.setup-check-${Date.now()}.tmp`);
    writeFileSync(testFile, "ok");
    rmSync(testFile, { force: true });
    return {
      name,
      status: "ok",
      message: `writable at ${dir}`,
    };
  } catch (err) {
    return {
      name,
      status: "fail",
      message: `unable to write to ${dir}: ${(err as Error).message}`,
      fix,
    };
  }
}

export function checkNotifyCapability(): CheckResult {
  if (process.platform !== "darwin") {
    return {
      name: "macOS notifications",
      status: "warn",
      message: `not macOS (platform=${process.platform}); desktop notifications disabled`,
      fix: "No action needed unless you want desktop notifications.",
    };
  }
  try {
    execSync(`osascript -e 'return 1'`, {
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3_000,
    });
    return {
      name: "macOS notifications",
      status: "ok",
      message: "osascript available — desktop notifications enabled",
    };
  } catch (err) {
    return {
      name: "macOS notifications",
      status: "warn",
      message: `osascript failed: ${(err as Error).message}`,
      fix: "System Integrity Protection may block osascript — notifications will be skipped.",
    };
  }
}

export function checkJq(): CheckResult {
  try {
    const which = process.platform === "win32" ? "where" : "which";
    const out = execSync(`${which} jq`, {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out) {
      return {
        name: "jq (optional)",
        status: "ok",
        message: `found at ${out.split("\n")[0]}`,
      };
    }
  } catch (ignored) { void ignored; }
  return {
    name: "jq (optional)",
    status: "warn",
    message: "jq not found on PATH",
    fix: "Install with `brew install jq` (macOS) — only needed for a few diagnostic scripts.",
  };
}

export function writeEnvVar(cwd: string, key: string, value: string): void {
  const envPath = path.join(cwd, ".env");
  let contents = "";
  if (existsSync(envPath)) {
    contents = readFileSync(envPath, "utf-8");
  }
  const lineRegex = new RegExp(`^\\s*${key}\\s*=.*$`, "m");
  const line = `${key}=${value}`;
  if (lineRegex.test(contents)) {
    contents = contents.replace(lineRegex, line);
  } else {
    if (contents.length > 0 && !contents.endsWith("\n")) contents += "\n";
    contents += `${line}\n`;
  }
  writeFileSync(envPath, contents);
}

export function runAllChecks(cwd: string = process.cwd()): CheckResult[] {
  return [
    checkEnvFile(cwd),
    checkNodeVersion(),
    checkTsx(cwd),
    checkPlaywrightBrowsers(),
    checkDirWritable(
      ".tracker/ directory",
      path.join(cwd, ".tracker"),
      "Check filesystem permissions in the repo root.",
    ),
    checkDirWritable(
      ".screenshots/ directory",
      path.join(cwd, ".screenshots"),
      "Check filesystem permissions in the repo root.",
    ),
    checkDirWritable(
      "data/onboarding/ directory",
      path.join(cwd, "data", "onboarding"),
      "Check filesystem permissions in the repo root (mkdir -p data/onboarding).",
    ),
    checkDirWritable(
      "data/downloads/ directory",
      path.join(cwd, "data", "downloads"),
      "Check filesystem permissions in the repo root (mkdir -p data/downloads).",
    ),
    checkDirWritable(
      "data/rosters/ directory",
      path.join(cwd, "data", "rosters"),
      "Check filesystem permissions in the repo root (mkdir -p data/rosters).",
    ),
    checkNotifyCapability(),
    checkJq(),
  ];
}

function renderStatus(s: CheckStatus): string {
  if (s === "ok") return styleText("green","[ok]  ");
  if (s === "warn") return styleText("yellow","[warn]");
  return styleText("red","[fail]");
}

export function renderResults(results: CheckResult[]): {
  exitCode: number;
  output: string;
} {
  const lines: string[] = [];
  lines.push(styleText("bold","HR Automation — environment check"));
  lines.push("");
  for (const r of results) {
    lines.push(`${renderStatus(r.status)}  ${styleText("bold",r.name)} — ${r.message}`);
    if (r.fix && r.status !== "ok") {
      lines.push(`        ${styleText("dim","fix:")} ${r.fix}`);
    }
  }
  lines.push("");
  const failed = results.filter((r) => r.status === "fail").length;
  const warned = results.filter((r) => r.status === "warn").length;
  if (failed > 0) {
    lines.push(
      styleText("red",
        `  ${failed} check${failed === 1 ? "" : "s"} failed — address the fix suggestions above.`,
      ),
    );
  } else if (warned > 0) {
    lines.push(
      styleText("yellow",
        `  All required checks passed (${warned} warning${warned === 1 ? "" : "s"}). You can run any workflow.`,
      ),
    );
  } else {
    lines.push(
      styleText("green",
        `  All ${results.length} checks passed. You're ready to run any workflow.`,
      ),
    );
  }
  lines.push("");
  return {
    exitCode: failed > 0 ? 1 : 0,
    output: lines.join("\n"),
  };
}

export function setupMain(): number {
  const results = runAllChecks();
  const { exitCode, output } = renderResults(results);
  console.log(output);
  return exitCode;
}

if (isMainModule(import.meta.url)) {
  process.exit(setupMain());
}
