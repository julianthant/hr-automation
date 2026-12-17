using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

sealed class Asset {
    public string Hash, Name;
    public long Size;
    public Asset(string[] fields) {
        Hash = fields[0];
        Name = fields[3].Replace('/', '\\');
        Storage.Require(Regex.IsMatch(Hash, @"\A[0-9a-f]{64}\z") &&
            Int64.TryParse(fields[1], out Size) && Size > 0 && Size < Int32.MaxValue);
        foreach (var part in Name.Split('\\'))
            Storage.Require(Regex.IsMatch(part, @"\A[a-zA-Z0-9@_+-][a-zA-Z0-9@_+. -]*\z") &&
                !Regex.IsMatch(part, @"[. ]$|^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)", RegexOptions.IgnoreCase));
    }

    public bool Matches(string folder) {
        string path = Path.Combine(folder, Name);
        return Storage.Check(path) && new FileInfo(path).Length == Size && Storage.FileHash(path) == Hash;
    }

    public void Extract(string folder, Stream input, byte[] buffer) {
        string path = Path.Combine(folder, Name);
        Storage.Require(!Storage.Check(path), Storage.Unsafe);
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            long remaining = Size;
            while (remaining > 0) {
                int count = input.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
                Storage.Require(count > 0);
                output.Write(buffer, 0, count);
                remaining -= count;
            }
        }
    }
}

sealed class Package {
    readonly List<Asset> app = new List<Asset>(), browser = new List<Asset>();
    readonly byte[] catalog;
    string revision;
    public byte[] Manager;
    public string Hash { get { return Storage.Digest(catalog); } }
    public static bool Bundled { get { return Assembly.GetExecutingAssembly().GetManifestResourceNames().Contains("payload"); } }

    Package(byte[] bytes) {
        catalog = bytes;
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in Encoding.UTF8.GetString(bytes).TrimEnd('\n').Split('\n')) {
            var fields = line.Split('\t');
            Storage.Require(fields.Length == 4 && names.Add(fields[2] + "/" + fields[3]));
            if (fields[2] == "app") {
                Storage.Require(revision == null);
                app.Add(new Asset(fields));
            } else {
                if (revision == null) revision = fields[2];
                Storage.Require(Regex.IsMatch(revision, @"\Achromium-[0-9]+\z") && revision == fields[2]);
                browser.Add(new Asset(fields));
            }
        }
        foreach (var name in new [] { "HRAutomation.exe", "node.exe", "dist/desktop/server.mjs", "dist/desktop/worker.mjs",
            "dist/dashboard/index.html", "runtime.tsv", "WebView2Loader.dll", "Migrate.exe" })
            Storage.Require(names.Contains("app/" + name));
        Storage.Require(names.Contains(revision + "/chrome.exe"));
    }

    static Stream Resource(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }

    static byte[] Bytes(string name) {
        using (var input = Resource(name))
        using (var output = new MemoryStream()) {
            input.CopyTo(output);
            return output.ToArray();
        }
    }

    public static Package Open() {
        Storage.Require(Bundled, "Run a complete HR Automation Setup installer.");
        var stamps = Encoding.UTF8.GetString(Bytes("checksums")).Split('\n');
        var package = new Package(Bytes("catalog")) { Manager = Bytes("manager") };
        using (var input = Resource("payload"))
            Storage.Require(stamps.Length == 3 && package.Hash == stamps[0] &&
                Storage.Hash(input) == stamps[1] && Storage.Digest(package.Manager) == stamps[2]);
        return package;
    }

    public static Package Installed(string root, Release release) {
        return new Package(Storage.Read(release.Receipt(root), release.Hash));
    }

    public void CheckReceipt(string root, Release release) {
        string file = release.Receipt(root);
        if (!Storage.Check(file) && release.Hash == Hash) Storage.Write(file, catalog);
        Storage.Require(Storage.FileHash(file) == release.Hash, "Installation inventory has changed. Preserve the folder for support.");
    }

    string Chrome(string root, Release release) {
        return Path.Combine(release.Group(root), "HR Automation Browsers", revision, "chrome-win64");
    }

    static bool Exact(string path, HashSet<string> files) {
        foreach (var child in Directory.EnumerateFileSystemEntries(path)) {
            var attributes = File.GetAttributes(child);
            Storage.Require(!attributes.HasFlag(FileAttributes.ReparsePoint), Storage.Unsafe);
            if (attributes.HasFlag(FileAttributes.Directory)) {
                if (!Exact(child, files)) return false;
            } else if (!files.Remove(child)) return false;
        }
        return true;
    }

    static bool Verify(string folder, List<Asset> assets) {
        if (!Storage.Check(folder, true)) return false;
        var files = new HashSet<string>(assets.Select(a => Path.Combine(folder, a.Name)));
        return Exact(folder, files) && files.Count == 0 && assets.All(a => a.Matches(folder));
    }

    public bool CanReuse(string root, Release release) { return Verify(Chrome(root, release), browser); }
    public bool Valid(string root, Release release) {
        return Verify(release.Folder(root), app) && CanReuse(root, release);
    }

    public Release Prepare(string root, List<Release> installed) {
        var reuse = installed.GroupBy(item => item.Set).Select(group => group.First())
            .FirstOrDefault(item => Installed(root, item).revision == revision && CanReuse(root, item));
        var release = new Release { Set = reuse == null ? Storage.Id() : reuse.Set, App = Storage.Id(), Hash = Hash };
        var bytes = app.Sum(asset => asset.Size) + (reuse == null ? browser.Sum(asset => asset.Size) : 0);
        Storage.Require(new DriveInfo(root.Substring(0, 3)).AvailableFreeSpace > bytes + 33554432,
            "Free at least " + (bytes / 1048576 + 33) + " MiB on the application drive and retry.");
        if (!Storage.Check(root, true)) Storage.Create(root);
        if (reuse == null) Storage.Create(release.Group(root));
        Storage.Create(release.Folder(root));
        var buffer = new byte[131072];
        using (var input = new GZipStream(Resource("payload"), CompressionMode.Decompress)) {
            foreach (var asset in app) asset.Extract(release.Folder(root), input, buffer);
            if (reuse == null) {
                Storage.Create(Chrome(root, release));
                foreach (var asset in browser) asset.Extract(Chrome(root, release), input, buffer);
                Storage.Require(input.ReadByte() == -1);
            }
        }
        Storage.Write(release.Receipt(root), catalog);
        Storage.Require(Installed(root, release).Valid(root, release));
        return release;
    }

    static void Clean(string folder, List<Asset> files, bool remove) {
        var directories = new HashSet<string>();
        foreach (var asset in files) {
            var path = Path.Combine(folder, asset.Name);
            if (asset.Matches(folder) && remove) File.Delete(path);
            for (var parent = Path.GetDirectoryName(path); parent != folder; parent = Path.GetDirectoryName(parent))
                directories.Add(parent);
        }
        if (!remove) return;
        foreach (var dir in directories.OrderByDescending(path => path.Length)) Storage.RemoveEmpty(dir);
        Storage.RemoveEmpty(folder);
    }

    public void Retire(string root, Release release, bool remove, bool includeBrowser) {
        Clean(release.Folder(root), app, remove);
        if (!includeBrowser) return;
        var chrome = Chrome(root, release);
        Clean(chrome, browser, remove);
        if (!remove) return;
        Storage.RemoveEmpty(Path.GetDirectoryName(chrome));
        Storage.RemoveEmpty(Path.GetDirectoryName(Path.GetDirectoryName(chrome)));
        Storage.RemoveEmpty(release.Group(root));
    }
}
