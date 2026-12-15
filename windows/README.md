# HR Automation for Windows

This desktop host uses Windows Forms and WebView2. It runs the dashboard on 127.0.0.1:3838 and uses the current checkout for workflows and local data. Keep the checkout and Node installation in place.

Use x64 Windows with .NET Framework 4.8, the WebView2 runtime, and x64 Node 26. Supply your operator configuration and private data separately. From the repository root in PowerShell run

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run setup
npm.cmd run build:dashboard
node windows/install.mjs
```

The installer downloads a pinned WebView2 SDK package from NuGet, checks its SHA-256 digest, compiles the host in the current user's local app data directory and adds a shortcut in Downloads. Quit any existing instance from its tray menu before updating. Rebuild the dashboard after UI or private value changes. Never distribute the generated dashboard, browser profile or operator configuration.

Open **HR Automation** from Downloads. Closing hides the app. Double-click the tray icon to restore it. Finish active work before choosing **Quit HR Automation**. Quit stops the server only if this app started it.
