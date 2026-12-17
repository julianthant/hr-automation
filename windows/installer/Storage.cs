using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

static class Storage {
    public const string Unsafe = "Use ordinary local folders without links or conflicting files. Preserve the existing installation and contact support.";
    public const string Damaged = "Invalid setup or installation inventory. Use a complete trusted installer. Preserve any existing program folder.";
    public static void Require(bool condition, string message = Damaged) {
        if (!condition) throw new IOException(message);
    }

    public static string Id() { return Guid.NewGuid().ToString("N").Substring(0, 16); }

    public static string Hash(Stream stream) {
        using (var sha = new SHA256Cng())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    public static string Digest(byte[] bytes) {
        using (var stream = new MemoryStream(bytes)) return Hash(stream);
    }

    public static bool Check(string path, bool directory = false) {
        Require(path.Length < (directory ? 248 : 260) && Regex.IsMatch(path, @"^[A-Za-z]:\\") &&
            Path.GetFullPath(path) == path && new DriveInfo(path.Substring(0, 3)).DriveType == DriveType.Fixed, Unsafe);
        var current = path.Substring(0, 3);
        foreach (var part in path.Substring(3).Split('\\')) {
            Require(part.Length > 0 && !Regex.IsMatch(part, @"[:/]|[. ]$"), Unsafe);
            current = Path.Combine(current, part);
            FileAttributes attributes;
            try { attributes = File.GetAttributes(current); }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }
            Require((attributes & FileAttributes.ReparsePoint) == 0 &&
                attributes.HasFlag(FileAttributes.Directory) == (current != path || directory), Unsafe);
        }
        return true;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, [Out] uint[] data);

    public static string FileHash(string path) {
        Require(Check(path), Unsafe);
        using (var stream = File.OpenRead(path)) {
            var info = new uint[13];
            Require(GetFileInformationByHandle(stream.SafeFileHandle, info) && info[10] == 1, Unsafe);
            return Hash(stream);
        }
    }

    public static void Create(string path) {
        Require(!Check(path, true), Unsafe);
        Directory.CreateDirectory(path);
        Require(Check(path, true), Unsafe);
    }

    public static void Write(string path, byte[] bytes) {
        Require(!Check(path), Unsafe);
        using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            file.Write(bytes, 0, bytes.Length);
            file.Flush(true);
        }
    }

    public static void RemoveEmpty(string folder) {
        if (Check(folder, true) && !Directory.EnumerateFileSystemEntries(folder).Any()) Directory.Delete(folder);
    }

    public static byte[] Read(string path, string hash) {
        Require(Check(path) && new FileInfo(path).Length < 1048576 && FileHash(path) == hash);
        return File.ReadAllBytes(path);
    }
}

sealed class Release {
    public string Set, App, Hash;
    public string Group(string root) { return Path.Combine(root, "set-" + Set); }
    public string Folder(string root) { return Path.Combine(Group(root), "app-" + App); }
    public string Receipt(string root) { return Path.Combine(root, App + ".tsv"); }
    public override string ToString() { return Set + " " + App + " " + Hash; }

    public static Release Parse(string line) {
        Storage.Require(Regex.IsMatch(line, @"\A[0-9a-f]{16} [0-9a-f]{16} [0-9a-f]{64}\z"));
        var fields = line.Split(' ');
        return new Release { Set = fields[0], App = fields[1], Hash = fields[2] };
    }
}

sealed class Snapshot {
    const string Header = "HR Automation 1";
    public string Phase = "empty", Manager = "-", Link = "-", LinkHash = "-", PreviousHash;
    public List<Release> Releases = new List<Release>();
    public List<Release> Prepared = new List<Release>();
    static string FileName(string root) { return Path.Combine(root, "install.state"); }

    public static Snapshot Load(string root) {
        var state = new Snapshot();
        if (!Storage.Check(root, true)) return state;
        var path = FileName(root);
        Storage.Require(Storage.Check(path) && new FileInfo(path).Length < 1048576,
            "Unrecognized HR Automation folder. Preserve it and resolve the conflict before installing.");
        state.PreviousHash = Storage.FileHash(path);
        var lines = File.ReadAllLines(path);
        Storage.Require(lines.Length >= 6 && lines[0] == Header &&
            lines[1] == Storage.Digest(Encoding.UTF8.GetBytes(String.Join("\n", lines.Skip(2)))));
        state.Phase = lines[2];
        state.Manager = lines[3];
        state.Link = lines[4];
        state.LinkHash = lines[5];
        Storage.Require(new [] { "ready", "installing", "removing", "empty" }.Contains(state.Phase) &&
            Regex.IsMatch(state.Manager, @"\A(-|[a-f0-9]{64})\z") &&
            Regex.IsMatch(state.Link, @"\A(-|HR Automation( \([0-9]+\))?\.lnk)\z") &&
            Regex.IsMatch(state.LinkHash, @"\A(-|[a-f0-9]{64})\z"));
        foreach (var line in lines.Skip(6)) {
            if (line.StartsWith("pending ")) state.Prepared.Add(Release.Parse(line.Substring(8)));
            else state.Releases.Add(Release.Parse(line));
        }
        Storage.Require((state.Phase == "empty") == (state.Releases.Count == 0));
        return state;
    }

    public void Save(string root, string phase) {
        Phase = phase;
        var path = FileName(root);
        var temp = Path.Combine(root, Storage.Id() + ".new");
        var lines = new [] { Phase, Manager, Link, LinkHash }.Concat(Releases.Select(item => item.ToString()))
            .Concat(Prepared.Select(item => "pending " + item));
        var body = String.Join("\n", lines);
        var bytes = Encoding.UTF8.GetBytes(Header + "\n" + Storage.Digest(Encoding.UTF8.GetBytes(body)) + "\n" + body);
        Storage.Write(temp, bytes);
        if (PreviousHash == null) File.Move(temp, path);
        else {
            Storage.Require(Storage.FileHash(path) == PreviousHash, Storage.Unsafe);
            File.Replace(temp, path, null);
        }
        PreviousHash = Storage.Digest(bytes);
    }
}
