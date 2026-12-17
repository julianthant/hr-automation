using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

static class Setup {
    const string Busy = "Finish active work, quit HR Automation from the tray and close its workers, browser and other setup windows. Retry when all have stopped.";
    const string Title = "HR Automation";
    static string Self { get { return Assembly.GetExecutingAssembly().Location; } }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(SafeProcessHandle handle, int flags, StringBuilder text, ref int length);

    [DllImport("kernel32.dll")]
    static extern SafeProcessHandle OpenProcess(int access, bool inherit, int processId);

    public static void Idle() {
        foreach (var process in Process.GetProcesses()) {
            using (process) {
                try {
                    if (!new [] { "HRAutomation", "Migrate", "node", "chrome" }.Contains(process.ProcessName, StringComparer.OrdinalIgnoreCase)) continue;
                    int length = 32768;
                    var path = new StringBuilder(length);
                    using (var handle = OpenProcess(0x1000, false, process.Id)) {
                        if (!handle.IsInvalid && QueryFullProcessImageName(handle, 0, path, ref length))
                            Storage.Require(!path.ToString().StartsWith(Integration.Root + "\\", StringComparison.OrdinalIgnoreCase), Busy);
                    }
                } catch (InvalidOperationException) { Trace.WriteLine("Process exited."); }
                catch (System.ComponentModel.Win32Exception error) { Trace.WriteLine(error.Message); }
            }
        }
    }

    static string Choose(string action, Snapshot state) {
#if FIXTURE
        return action;
#else
        var buttons = MessageBoxButtons.OKCancel;
        var text = "Install or repair HR Automation for this account and add a shortcut in Downloads?";
        if (action == "--uninstall") text = "Remove installed builds and their browser files? Your data and personal files will stay.";
        else if (action == "--rollback") text = "Restore the previous working build? User data stays in place.";
        else if (state.Phase == "removing") {
            action = "--uninstall";
            text = "Finish the interrupted uninstall? Run setup again afterwards to reinstall.";
        } else if (state.Phase == "ready") {
            buttons = MessageBoxButtons.YesNoCancel;
            text = "Choose Yes to install this build or repair it.\nChoose No to restore the previous working build.";
        }
        var result = MessageBox.Show(text + "\n\nFinish all work and quit from the tray first.", Title, buttons, MessageBoxIcon.Question);
        if (result == DialogResult.Cancel) return null;
        return result == DialogResult.No ? "--rollback" : action;
#endif
    }

    static bool DelegateRemoval(string action) {
        if (action != "--uninstall" || !String.Equals(Self, Integration.Manager, StringComparison.OrdinalIgnoreCase)) return false;
        var state = Snapshot.Load(Integration.Root);
        var bytes = Storage.Read(Self, state.Manager);
        var helper = Path.Combine(Path.GetTempPath(), "HR Removal " + Storage.Id() + ".exe");
        Storage.Write(helper, bytes);
        Storage.Require(Storage.FileHash(helper) == state.Manager);
        Process.Start(new ProcessStartInfo(helper, "--uninstall") { UseShellExecute = false });
        return true;
    }

    static string Apply(string action, Snapshot state) {
        if (action != "--uninstall") Integration.Prerequisites();
        bool reserved;
#if FIXTURE
        var name = @"Local\HR-Automation.Fixture." + Path.GetFileName(Environment.CurrentDirectory);
#else
        var name = @"Local\HR-Automation.ShowDashboard.Staged";
#endif
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, name, out reserved)) {
            Storage.Require(reserved, Busy);
            Idle();
            if (action == "--uninstall") return Lifecycle.Remove(state);
            if (action == "--rollback") return Lifecycle.Rollback(state);
            return Lifecycle.Install(state);
        }
    }

    static string Change(string action) {
        var state = Snapshot.Load(Integration.Root);
        action = Choose(action, state);
        if (action == null) return null;
#if FIXTURE
        return Apply(action, state);
#else
        string result = null;
        Exception failure = null;
        using (var progress = new Form {
            Text = "HR Automation setup in progress", Width = 420, Height = 100,
            FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen,
            ControlBox = false, Padding = new Padding(16)
        }) {
            progress.Controls.Add(new ProgressBar { Dock = DockStyle.Fill, Style = ProgressBarStyle.Marquee });
            var work = new Thread(() => {
                try { result = Apply(action, state); }
                catch (Exception error) { failure = error; }
                finally { progress.BeginInvoke(new Action(progress.Close)); }
            });
            work.SetApartmentState(ApartmentState.STA);
            progress.Shown += delegate { work.Start(); };
            progress.ShowDialog();
            work.Join();
        }
        if (failure != null) throw failure;
        return result;
#endif
    }

    static void Report(string text, bool error) {
        if (text == null) return;
#if FIXTURE
        Console.WriteLine(text);
#else
        MessageBox.Show(text, Title, MessageBoxButtons.OK, error ? MessageBoxIcon.Error : MessageBoxIcon.Information);
#endif
    }

    [STAThread] static int Main(string[] args) {
        try {
            string action = args.Length == 0 ? (Package.Bundled ? "--install" : "--launch") : args.Single();
            Integration.Resolve(action == "--launch");
            Storage.Require(new [] { "--launch", "--install", "--rollback", "--uninstall" }.Contains(action),
                "Run setup without arguments or use --rollback or --uninstall.");
            if (DelegateRemoval(action)) return 0;
            bool first;
            string result;
            var key = Storage.Digest(Encoding.UTF8.GetBytes(Integration.Root.ToUpperInvariant()));
            using (var gate = new Mutex(true, @"Global\HRAutomation.Setup." + key, out first)) {
                Storage.Require(first, Busy);
                if (action == "--launch") {
#if FIXTURE
                    Lifecycle.Launch("--verify");
#else
                    Lifecycle.Launch("");
#endif
                    return 0;
                }
                result = Change(action);
            }
            Report(result, false);
            return 0;
        } catch (Exception error) {
            Report(error.Message + "\nCheck disk space and folder permissions. Close the app and retry with a trusted installer.", true);
            return 1;
        }
    }
}
