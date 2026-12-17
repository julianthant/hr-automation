using System;
using System.Diagnostics;
using System.Linq;
using System.IO;
using System.Threading;

static class Migration {
    static readonly string Program = AppDomain.CurrentDomain.BaseDirectory;

    static int Main(string[] args) {
        bool isolated = args.Length > 0 && args[0] == "--isolated";
        if (isolated) args = args.Skip(1).ToArray();
        if (!ValidArguments(args)) {
            Console.Error.WriteLine("Use Migrate.exe preview SOURCE, apply SOURCE TOKEN or rollback TOKEN.");
            return 1;
        }
        try {
            string suffix = isolated ? ".Isolated." + Guid.NewGuid() : "";
            using (Reserve(".Staged" + suffix))
            using (Reserve(suffix)) {
                return Run(args, isolated);
            }
        } catch (Exception) {
            Console.Error.WriteLine("Migration unavailable. Quit both apps and workers. Check local paths, permissions and database locks.");
            return 1;
        }
    }

    static bool ValidArguments(string[] args) {
        return (args.Length == 2 && (args[0] == "preview" || args[0] == "rollback"))
            || (args.Length == 3 && args[0] == "apply");
    }

    static EventWaitHandle Reserve(string suffix) {
        bool first;
        var handle = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\HR-Automation.ShowDashboard" + suffix, out first);
        if (!first) throw new IOException();
        return handle;
    }

    static void CheckLocal(string path) {
        if (String.IsNullOrWhiteSpace(path) || Path.GetFullPath(path) != path ||
            path.StartsWith(@"\") || new DriveInfo(Path.GetPathRoot(path)).DriveType != DriveType.Fixed)
            throw new IOException();
        for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent) {
            if ((File.GetAttributes(dir.FullName) & FileAttributes.ReparsePoint) != 0) throw new IOException();
        }
    }

    static FileStream LockDatabase(string source) {
        if (source == null) return null;
        CheckLocal(source);
        string tracker = Path.Combine(source, ".tracker");
        if (!Directory.Exists(tracker)) return null;
        CheckLocal(tracker);
        string database = Path.Combine(tracker, "state.db");
        if (!File.Exists(database)) return null;
        if ((File.GetAttributes(database) & FileAttributes.ReparsePoint) != 0) throw new IOException();
        var stream = new FileStream(database, FileMode.Open, FileAccess.Read, FileShare.None);
        if (stream.Length < 100 || stream.Length > 1073741824) {
            stream.Dispose();
            throw new IOException();
        }
        return stream;
    }

    static int Run(string[] args, bool isolated) {
        string local = isolated ? Environment.CurrentDirectory : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string home = isolated ? local : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        CheckLocal(local);
        CheckLocal(home);
        string source = args[0] == "rollback" ? null : args[1];
        var info = new ProcessStartInfo(Path.Combine(Program, "node.exe"), "--no-global-search-paths dist/desktop/migrate.mjs") {
            WorkingDirectory = Program, UseShellExecute = false, RedirectStandardInput = true
        };
        var env = info.EnvironmentVariables;
        env.Clear();
        env["SystemRoot"] = Path.GetDirectoryName(Environment.SystemDirectory);
        env["HRAUTO_DESKTOP_DATA"] = Path.Combine(local, "HR Automation");
        env["MIGRATION_HOME"] = home;
        env["MIGRATION_DRIVES"] = String.Concat(DriveInfo.GetDrives()
            .Where(drive => drive.DriveType == DriveType.Fixed).Select(drive => drive.Name[0]));
        env["MIGRATION_MODE"] = args[0];
        env["MIGRATION_TOKEN"] = args[0] == "preview" ? "" : args[args.Length - 1];
        if (source != null) env["MIGRATION_SOURCE"] = source;
        using (var database = LockDatabase(source)) {
            env["MIGRATION_BYTES"] = database == null ? "0" : database.Length.ToString();
            using (var child = Process.Start(info)) {
                try {
                    if (database != null) database.CopyTo(child.StandardInput.BaseStream);
                    child.StandardInput.Close();
                } catch (IOException) {
                    child.WaitForExit();
                    return 1;
                }
                child.WaitForExit();
                return child.ExitCode;
            }
        }
    }
}
