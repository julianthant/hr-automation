using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;

static class Lifecycle {
    static string Root { get { return Integration.Root; } }
    static string Manager { get { return Integration.Manager; } }
    const string NoInstall = "No active installation. Run the complete HR Automation Setup installer.";
    const string Changed = "The launcher has changed. Preserve the file and have support check the installation.";

    static void CheckManager(Snapshot state) {
        if (Storage.Check(Manager))
            Storage.Require(state.Manager == Storage.FileHash(Manager), Changed);
    }

    public static void Launch(string argument) {
        var state = Snapshot.Load(Root);
        Storage.Require(state.Phase == "ready", NoInstall);
        CheckManager(state);
        var active = state.Releases.First();
        var host = Path.Combine(active.Folder(Root), "HRAutomation.exe");
        Storage.Require(Storage.Check(host), "Missing host. Close the application and run setup to repair it.");
        var info = new ProcessStartInfo(host, argument) { WorkingDirectory = active.Folder(Root), UseShellExecute = false };
        using (var process = Process.Start(info)) {
#if FIXTURE
            Storage.Require(process.WaitForExit(90000) && process.ExitCode == 0, "Installed host verification failed.");
#endif
        }
    }

    static void FailPoint(string point) {
#if FIXTURE
        if (Environment.GetEnvironmentVariable("BREAK_AT") == point) Environment.Exit(37);
#endif
    }

    static void PublishManager(Snapshot state, Package package) {
        if (Storage.Check(Manager)) {
            CheckManager(state);
            return;
        }
        var path = Path.Combine(Root, Storage.Id() + ".exe");
        Storage.Write(path, package.Manager);
        state.Manager = Storage.Digest(package.Manager);
        state.Save(Root, state.Phase);
        File.Move(path, Manager);
    }

    public static string Install(Snapshot state) {
        Storage.Require(state.Phase != "removing", "Run uninstall again to finish the interrupted removal before reinstalling.");
        Integration.Register("check");
        CheckManager(state);
        var package = Package.Open();
        foreach (var item in state.Releases.Concat(state.Prepared)) package.CheckReceipt(Root, item);
        var root = state.PreviousHash == null ? Root + "-" + Storage.Id() : Root;
        bool first = state.Phase != "ready";
        if (root != Root) Storage.Require(!Storage.Check(root, true), Storage.Unsafe);
        var current = state.Releases.FirstOrDefault();
        bool same = current != null && current.Hash == package.Hash;
        var release = same && package.Valid(root, current) ? current :
            state.Prepared.FirstOrDefault(item => item.Hash == package.Hash && package.Valid(root, item));
        if (release == null) release = package.Prepare(root, state.Releases);
        if (first) {
            if (release != current) state.Releases.Insert(0, release);
            state.Save(root, "installing");
            if (root != Root) Directory.Move(root, Root);
        } else if (release != current && !state.Prepared.Contains(release)) {
            state.Prepared.Add(release);
            state.Save(root, "ready");
        }
        FailPoint("prepared");
        PublishManager(state, package);
        Integration.Register("write");
        Integration.Shortcut(state, Root);
        FailPoint("integrated");
        if (!first && release != current) {
            state.Prepared.Remove(release);
            state.Releases.Insert(0, release);
        }
        Setup.Idle();
        state.Save(Root, "ready");
        return "HR Automation is ready. Open " + state.Link + " in Downloads.";
    }

    public static string Rollback(Snapshot state) {
        Storage.Require(state.Phase == "ready", NoInstall);
        CheckManager(state);
        var active = state.Releases.First();
        var target = state.Releases.Skip(1).FirstOrDefault(item => item.Hash != active.Hash &&
            Package.Installed(Root, item).Valid(Root, item));
        Storage.Require(target != null, "No intact previous build. Use a trusted offline installer to repair the app.");
        Setup.Idle();
        state.Releases.Remove(target);
        state.Releases.Insert(0, target);
        state.Save(Root, "ready");
        return "Previous application restored. Open " + state.Link + " in Downloads.";
    }

    static void Clean(Snapshot state, bool remove) {
        var sets = new HashSet<string>();
        foreach (var item in state.Releases.Concat(state.Prepared)) {
            var package = Package.Installed(Root, item);
            package.Retire(Root, item, remove, sets.Add(item.Set));
        }
    }

    public static string Remove(Snapshot state) {
        Storage.Require(state.Phase != "empty", NoInstall);
        CheckManager(state);
        Integration.OwnsLink(state);
        Clean(state, false);
        Setup.Idle();
        state.Save(Root, "removing");
        Clean(state, true);
        FailPoint("removed");
        if (Integration.OwnsLink(state)) File.Delete(Path.Combine(Integration.Downloads, state.Link));
        Integration.Register("remove");
        CheckManager(state);
        if (Storage.Check(Manager)) File.Delete(Manager);
        var empty = new Snapshot { PreviousHash = state.PreviousHash };
        empty.Save(Root, "empty");
        foreach (var item in state.Releases.Concat(state.Prepared)) {
            var path = item.Receipt(Root);
            if (Storage.Check(path) && Storage.FileHash(path) == item.Hash) File.Delete(path);
        }
        return "HR Automation removed. User data, changed files and the installation ownership record are preserved.";
    }
}
