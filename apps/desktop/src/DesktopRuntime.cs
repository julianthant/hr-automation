using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

static class DesktopRuntime {
    public static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    public static string Project, Node, Data, Profile, Browser, Logs;
#if STAGED
    public static readonly bool Staged = true;
#else
    public static readonly bool Staged = false;
#endif

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("shell32.dll")] static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [STAThread] static void Main(string[] args) {
        bool first;
        bool verify = Array.IndexOf(args, "--verify") >= 0;
        string mode = (Staged ? ".Staged" : "") + (verify ? ".Verify" : "");
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\HR-Automation.ShowDashboard" + mode, out first)) {
            if (!first) { signal.Set(); return; }
            SetProcessDPIAware();
            SetCurrentProcessExplicitAppUserModelID("Local.HRAutomation.Desktop");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                Initialize(verify);
                HRApp.Run(signal, verify);
            } catch (Exception error) { Fail(error, verify); }
        }
    }

    static void Initialize(bool verify) {
#if STAGED
        Project = Folder;
        Node = Path.Combine(Folder, "node.exe");
        string parent = verify ? Path.GetTempPath() : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (String.IsNullOrEmpty(parent)) throw new Exception("Windows local application data is unavailable.");
        Data = Path.Combine(parent, verify ? "HR Verify " + Guid.NewGuid() : "HR Automation");
        string dataPath = Path.GetFullPath(Data) + Path.DirectorySeparatorChar;
        if (dataPath.StartsWith(Folder, StringComparison.OrdinalIgnoreCase) || Folder.StartsWith(dataPath, StringComparison.OrdinalIgnoreCase))
            throw new Exception("Move the application outside its data directory.");
        Logs = Directory.CreateDirectory(Path.Combine(Data, "logs")).FullName;
        Profile = Directory.CreateDirectory(Path.Combine(Data, "profile")).FullName;
        Browser = Path.Combine(Data, "browser", "WebView2");
        Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", Browser);
        CheckFiles();
#else
        var installation = File.ReadAllLines(Path.Combine(Folder, "installation.txt"));
        Project = installation[0];
        Node = installation[1];
        Data = Profile = Project;
        Logs = Folder;
        Browser = Path.Combine(Folder, verify ? "VerifyProfile" : "Profile");
#endif
        CheckWebView();
    }

    static void CheckFiles() {
        var manifest = Path.Combine(Folder, "runtime.tsv");
        if (!File.Exists(manifest)) throw new Exception("Missing runtime.tsv. Restore the complete application folder.");
        int count = 0;
        foreach (var line in File.ReadLines(manifest)) {
            var fields = line.Split('\t');
            if (fields.Length != 3) throw new Exception("Invalid runtime.tsv. Restore the complete application folder.");
            var file = new FileInfo(Path.Combine(Folder, fields[2]));
            if (!file.FullName.StartsWith(Folder, StringComparison.OrdinalIgnoreCase) ||
                !file.Exists || file.Length != long.Parse(fields[1]))
                throw new Exception("Missing or damaged " + fields[2] + ". Restore the complete application folder.");
            count++;
        }
        if (count == 0) throw new Exception("Empty runtime.tsv. Restore the complete application folder.");
    }

    static void CheckWebView() {
        try {
            if (String.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()))
                throw new Exception("No WebView2 runtime detected.");
        } catch (Exception e) {
            throw new Exception("Install or repair the Microsoft Edge WebView2 Runtime for x64 Windows.", e);
        }
    }

    public static Process StartNode(string arguments, bool verify) {
        var info = new ProcessStartInfo(Node, arguments) {
            WorkingDirectory = Profile, UseShellExecute = false, CreateNoWindow = true
        };
        var env = info.EnvironmentVariables;
        if (Staged) {
            foreach (string key in new [] {"NODE_PATH", "NODE_OPTIONS", "NODE_COMPILE_CACHE", "NAPI_RS_NATIVE_LIBRARY_PATH"})
                env.Remove(key);
            Workspace.Configure(info);
            env["HRAUTO_DESKTOP_DATA"] = Data;
            env["HRAUTO_TRACKER_DIR"] = Path.Combine(Data, "tracker");
        } else if (verify) {
            env["HRAUTO_TRACKER_DIR"] = Path.Combine(Project, "generated", ".desktop-bench", Guid.NewGuid().ToString());
        }
        if (verify) {
            env["CAPTURE_NGROK"] = "0";
            env["CAPTURE_NGROK_URL"] = "";
            env["CAPTURE_PUBLIC_URL"] = "";
        }
        return Process.Start(info);
    }

    public static void Fail(Exception error, bool verify) {
        Environment.ExitCode = 1;
        if (Logs != null && Directory.Exists(Logs)) {
            try { File.WriteAllText(Path.Combine(Logs, "app-error.log"), error.ToString()); }
            catch (Exception logError) { Trace.TraceError(logError.Message); }
        }
        if (!verify) MessageBox.Show(error.Message, "HR Automation", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
