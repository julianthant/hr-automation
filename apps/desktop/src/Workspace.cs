using System;
using System.IO;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

static class Workspace {
    static bool cancelled;
    static readonly byte[] Key = NewKey();

    static byte[] NewKey() {
        var bytes = new byte[32];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        return bytes;
    }

    public static void Configure(ProcessStartInfo info) {
        info.EnvironmentVariables["HRAUTO_PICKER_KEY"] = Convert.ToBase64String(Key);
        var drives = new StringBuilder();
        foreach (var drive in DriveInfo.GetDrives())
            if (drive.DriveType == DriveType.Fixed) drives.Append(drive.Name[0]);
        info.EnvironmentVariables["HRAUTO_FIXED_DRIVES"] = drives.ToString();
    }

    static string Sign(string command, string path) {
        using (var mac = new HMACSHA256(Key))
            return Convert.ToBase64String(mac.ComputeHash(Encoding.UTF8.GetBytes(command + "|" + path)));
    }

    static string Choose(Form owner, bool verify) {
        string path;
        if (verify) {
            if (!cancelled) { cancelled = true; return "cancel"; }
            path = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "Selected " + Path.GetFileName(DesktopRuntime.Data))).FullName;
        } else {
            using (var picker = new FolderBrowserDialog()) {
                picker.Description = "Choose a private local HR workspace";
                if (picker.ShowDialog(owner) != DialogResult.OK) return "cancel";
                path = picker.SelectedPath;
            }
        }
        if (!Fixed(path)) return "invalid";
        return "selected|" + Sign("choose", path) + "|" + path;
    }

    static bool Fixed(string path) {
        return path.Length > 3 && path[1] == ':' && path[2] == '\\' &&
            new DriveInfo(path.Substring(0, 3)).DriveType == DriveType.Fixed;
    }

    static string Open(string message, bool verify) {
        string[] parts = message.Split('|');
        if (parts.Length != 3 || parts[0] != "open" || parts[1] != Sign("open", parts[2])) return "invalid";
        string path = parts[2];
        if (!Fixed(path) || !Directory.Exists(path)) return "invalid";
        for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent)
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) return "invalid";
        if (!verify) Process.Start(new ProcessStartInfo(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
            "\"" + path + "\"") { UseShellExecute = false });
        return "opened";
    }

    public static void Attach(Form owner, CoreWebView2 core, string home, bool verify) {
        bool pending = false;
        core.WebMessageReceived += (sender, e) => {
            if (pending || !Trusted(e.Source, home) || core.Source != e.Source) return;
            string message;
            try { message = e.TryGetWebMessageAsString(); }
            catch (ArgumentException) { return; }
            catch (InvalidOperationException) { return; }
            if (message != "choose" && !message.StartsWith("open|", StringComparison.Ordinal)) return;
            string source = e.Source;
            pending = true;
            owner.BeginInvoke(new Action(() => {
                try {
                    if (core.Source != source) return;
                    string result;
                    try { result = message == "choose" ? Choose(owner, verify) : Open(message, verify); }
                    catch (Exception) { result = "invalid"; }
                    if (core.Source == source) core.PostWebMessageAsString("workspace|" + result);
                } finally { pending = false; }
            }));
        };
    }

    static bool Trusted(string address, string home) {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) &&
            uri.GetLeftPart(UriPartial.Authority) == home.TrimEnd('/') &&
            (uri.AbsolutePath == "/" || uri.AbsolutePath == "/index.html");
    }
}
