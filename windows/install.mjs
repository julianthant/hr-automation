// Run from the repository root after building the dashboard locally.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

if (process.platform !== "win32" || process.arch !== "x64") throw Error("Requires x64 Windows and x64 Node.");
if (!existsSync("dist/dashboard/index.html")) throw Error("Run npm.cmd run build:dashboard first.");
const buildOnly = process.argv.includes("--build-only");
const app = buildOnly ? resolve("dist/windows") : join(process.env.LOCALAPPDATA, "HR-Automation", "development");
mkdirSync(app, { recursive: true });
const shell = script => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; " + script], {cwd:app, stdio:"inherit"});
if (!buildOnly) shell("if(Get-Process HRAutomation -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $PWD 'HRAutomation.exe') }){throw 'Quit HR Automation from the system tray before installing.'}");
await import("./build-server.mjs");

const version = "1.0.4370.26";
const response = await fetch(`https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${version}/microsoft.web.webview2.${version}.nupkg`);
if (!response.ok) throw Error("WebView2 download failed: " + response.status);
const bytes = Buffer.from(await response.arrayBuffer());
if (createHash("sha256").update(bytes).digest("hex") !== "1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4") throw Error("WebView2 package checksum mismatch.");
const zip = await JSZip.loadAsync(bytes);
for (const name of ["lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.WinForms.dll", "build/native/x64/WebView2Loader.dll", "LICENSE.txt", "NOTICE.txt"]) {
  writeFileSync(join(app, name.split("/").at(-1)), await zip.file(name).async("nodebuffer"));
}

// Render the project's existing SVG into a multi-resolution Windows icon.
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const svg = readFileSync("src/dashboard/public/favicon.svg", "utf8");
  const sizes = [16,24,32,48,64,128,256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const parts = [header];
  let offset = header.length;
  for (const [i, size] of sizes.entries()) {
    await page.setViewportSize({width:size, height:size});
    await page.setContent("<style>body{margin:0}</style>" + svg.replace('width="64" height="64"', `width="${size}" height="${size}"`));
    const png = await page.screenshot({omitBackground:true});
    if (size === 256) writeFileSync(join(app, "startup-mark.png"), png);
    const pos = 6 + 16 * i;
    header[pos] = header[pos+1] = size % 256;
    header.writeUInt16LE(1, pos+4);
    header.writeUInt16LE(32, pos+6);
    header.writeUInt32LE(png.length, pos+8);
    header.writeUInt32LE(offset, pos+12);
    parts.push(png);
    offset += png.length;
  }
  writeFileSync(join(app,"HR.ico"), Buffer.concat(parts));
} finally {
  await browser.close();
}

execFileSync(join(process.env.SystemRoot,"Microsoft.NET","Framework64","v4.0.30319","csc.exe"), [
  "/nologo", "/target:winexe", "/platform:x64", "/win32icon:HR.ico", "/resource:startup-mark.png,StartupMark", "/out:HRAutomation.exe",
  "/reference:Microsoft.Web.WebView2.Core.dll", "/reference:Microsoft.Web.WebView2.WinForms.dll",
  "/reference:System.Net.Http.dll", resolve("apps/desktop/src/HRApp.cs"), resolve("apps/desktop/src/StartupScreen.cs")
], {cwd:app, stdio:"inherit"});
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
