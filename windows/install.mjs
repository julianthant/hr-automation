// Run from the repository root after building the dashboard locally.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildHost } from "./build-host.mjs";

if (process.platform !== "win32" || process.arch !== "x64") throw Error("Requires x64 Windows and x64 Node.");
if (!existsSync("dist/dashboard/index.html")) throw Error("Run npm.cmd run build:dashboard first.");
const buildOnly = process.argv.includes("--build-only");
const app = buildOnly ? resolve("dist/windows") : join(process.env.LOCALAPPDATA, "HR-Automation", "development");
mkdirSync(app, { recursive: true });
const shell = script => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; " + script], {cwd:app, stdio:"inherit"});
if (!buildOnly) shell("if(Get-Process HRAutomation -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $PWD 'HRAutomation.exe') }){throw 'Quit HR Automation from the system tray before installing.'}");
await import("./build-server.mjs");
await buildHost(app, false);
writeFileSync(join(app,"installation.txt"), process.cwd()+"\n"+process.execPath+"\n");
if (buildOnly) process.exit(0);
shell(`
$downloads=(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
$link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $downloads 'HR Automation.lnk'))
$link.TargetPath=Join-Path $PWD 'HRAutomation.exe'
$link.WorkingDirectory=$PWD.Path
$link.IconLocation=$link.TargetPath+',0'
$link.Description='Open HR Automation'
$link.Save()
`);
console.log("Installed HR Automation. Open the shortcut in Downloads.");
