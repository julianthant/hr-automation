using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32;

static class Integration {
    const string Conflict = "A different uninstall registration exists. Preserve it and resolve the conflict before installing.";
    const string WebView = @"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    const string Uninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\HR Automation x64";
    const string Owner = "HRAutomationInstaller";
    const string Product = "HR Automation per-user v1";
    public static string Root, Downloads;
    public static string Manager { get { return Path.Combine(Root, "HR Automation.exe"); } }

    [DllImport("shell32.dll")]
    static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);

    static string Known(string name) {
        var guid = new Guid(name);
        IntPtr result;
        Marshal.ThrowExceptionForHR(SHGetKnownFolderPath(ref guid, 0, IntPtr.Zero, out result));
        try { return Marshal.PtrToStringUni(result); }
        finally { Marshal.FreeCoTaskMem(result); }
    }

    public static void Resolve(bool launch) {
#if FIXTURE
        var home = Environment.CurrentDirectory;
        Storage.Require(Path.GetFileName(home).StartsWith("HR fixture ") && Storage.Check(Path.Combine(home, "synthetic")));
        var local = Path.Combine(home, "Local");
#else
        var local = Known("F1B32785-6FBA-4FCF-9D55-7B8E7F157091");
#endif
        Storage.Require(Storage.Check(local, true), Storage.Unsafe);
        Root = Path.Combine(local, "Programs", "HR Automation");
        if (launch) return;
#if FIXTURE
        Downloads = Path.Combine(home, "Incoming");
        var desktop = Path.Combine(home, "Desktop");
#else
        Storage.Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator),
            "Run setup normally as the intended user. Do not run as administrator.");
        Downloads = Known("374DE290-123F-4565-9164-39C4925E467B");
        var desktop = Known("B4BFCC3A-DB2C-424C-B029-7FE99A87C641");
#endif
        Storage.Require(Storage.Check(Downloads, true) &&
            !String.Equals(Downloads, desktop, StringComparison.OrdinalIgnoreCase) &&
            !Downloads.StartsWith(local + "\\", StringComparison.OrdinalIgnoreCase) &&
            !local.StartsWith(Downloads + "\\", StringComparison.OrdinalIgnoreCase),
            "Restore separate Local AppData and Downloads folders on fixed local drives. Do not redirect Downloads to Desktop.");
    }

    static bool RegisteredWebView(RegistryHive hive) {
        using (var registry = RegistryKey.OpenBaseKey(hive, RegistryView.Registry32))
        using (var key = registry.OpenSubKey(WebView)) {
            Version version;
            return key != null && Version.TryParse(key.GetValue("pv") as string, out version) && version.Major > 0;
        }
    }

    public static void Prerequisites() {
#if FIXTURE
        bool webview = !File.Exists("missing-webview");
        bool framework = !File.Exists("missing-framework");
#else
        bool webview = RegisteredWebView(RegistryHive.LocalMachine) || RegisteredWebView(RegistryHive.CurrentUser);
        bool framework = Convert.ToInt32(Registry.GetValue(
            @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full", "Release", 0)) >= 528040;
#endif
        Storage.Require(Environment.Is64BitProcess && framework, "Use x64 Windows with .NET Framework 4.8 or later.");
        Storage.Require(webview, "Install or repair the Microsoft Edge WebView2 Runtime for x64 Windows, then run setup again.");
    }

    static Dictionary<string, string> Registration() {
        return new Dictionary<string, string> {
            { Owner, Product }, { "DisplayName", "HR Automation" }, { "InstallLocation", Root },
            { "DisplayIcon", Manager }, { "UninstallString", "\"" + Manager + "\" --uninstall" }
        };
    }

    public static void Register(string action) {
        var values = Registration();
#if FIXTURE
        var file = Path.Combine(Environment.CurrentDirectory, "HKCU.txt");
        var bytes = Encoding.UTF8.GetBytes(String.Join("\n", values.Select(pair => pair.Key + "=" + pair.Value)));
        if (Storage.Check(file)) {
            if (Storage.FileHash(file) != Storage.Digest(bytes)) {
                Storage.Require(action == "remove", Conflict);
                return;
            }
            if (action == "remove") File.Delete(file);
        } else if (action == "write") Storage.Write(file, bytes);
#else
        using (var existing = Registry.CurrentUser.OpenSubKey(Uninstall, action != "check")) {
            if (existing == null) {
                if (action == "write") {
                    using (var key = Registry.CurrentUser.CreateSubKey(Uninstall)) {
                        Storage.Require(key.ValueCount == 0 && key.SubKeyCount == 0, Conflict);
                        key.SetValue(Owner, Product);
                        foreach (var entry in values) key.SetValue(entry.Key, entry.Value);
                    }
                }
                return;
            }
            bool owned = existing.SubKeyCount == 0 && existing.GetValue(Owner) as string == Product &&
                existing.GetValueNames().All(name => values.ContainsKey(name) &&
                    existing.GetValueKind(name) == RegistryValueKind.String && existing.GetValue(name) as string == values[name]);
            if (action == "remove") {
                if (owned) Registry.CurrentUser.DeleteSubKey(Uninstall);
                return;
            }
            Storage.Require(owned, Conflict);
            if (action == "write")
                foreach (var entry in values) if (existing.GetValue(entry.Key) == null) existing.SetValue(entry.Key, entry.Value);
        }
#endif
    }

    public static bool OwnsLink(Snapshot state) {
        if (state.Link == "-") return false;
        var path = Path.Combine(Downloads, state.Link);
        return Storage.Check(path) && Storage.FileHash(path) == state.LinkHash;
    }

    public static void Shortcut(Snapshot state, string root) {
        if (OwnsLink(state)) return;
        var link = "HR Automation.lnk";
        for (int i = 2; Storage.Check(Path.Combine(Downloads, link)); i++) link = "HR Automation (" + i + ").lnk";
        var temporary = Path.Combine(Downloads, Storage.Id() + ".lnk");
        Storage.Require(!Storage.Check(temporary));
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic shortcut = shell.CreateShortcut(temporary);
        shortcut.TargetPath = Manager;
        shortcut.WorkingDirectory = Root;
        shortcut.Description = "Open HR Automation";
        shortcut.Save();
        state.Link = link;
        state.LinkHash = Storage.FileHash(temporary);
        state.Save(root, state.Phase);
        File.Move(temporary, Path.Combine(Downloads, link));
    }
}
