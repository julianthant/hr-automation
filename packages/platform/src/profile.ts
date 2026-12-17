import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, parse, relative, resolve, sep } from "node:path";

export class ProfileError extends Error {}

export function requireProfile(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ProfileError(message);
}

const unsafe = "Choose separate local folders without links, aliases, devices or traversal.";

export function checkPathParts(path: string) {
  const parts = path.slice(parse(path).root.length).split(sep);
  requireProfile(parts.every(part =>
    part && !/[. ]$|[:*?"<>|\p{Cc}]|^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu.test(part)), unsafe);
}

export function inspect(path: string, kind: "file" | "directory") {
  requireProfile(path === resolve(path) && (process.platform !== "win32" || /^[a-z]:\\/i.test(path)), unsafe);
  checkPathParts(path);
  const base = parse(path).root;
  let cursor = base;
  for (const part of path.slice(base.length).split(sep)) {
    cursor = join(cursor, part);
    const stat = lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat) return false;
    requireProfile(!stat.isSymbolicLink() && !relative(cursor, realpathSync.native(cursor)), unsafe);
    requireProfile(cursor === path && kind === "file" ? stat.isFile() && stat.nlink === 1 : stat.isDirectory(), unsafe);
  }
  return true;
}

export function separate(a: string, b: string) {
  for (const diff of [relative(a, b), relative(b, a)]) {
    requireProfile(diff === ".." || diff.startsWith(".." + sep) || parse(diff).root, unsafe);
  }
}

export function versionFile(profile: string) {
  return join(profile, "profile.json");
}

export function profileMetadata(migration?: { recovery: string; token: string; fingerprint: string }) {
  return JSON.stringify({ version: 1, migration }) + "\n";
}

export function initializeProfile(profile: string) {
  try {
    inspect(join(dirname(profile), "tracker"), "directory");
    if (!inspect(profile, "directory")) mkdirSync(profile, { recursive: true });
    for (const name of ["settings.json", "settings.json.bak"]) inspect(join(profile, "config", name), "file");
    const file = versionFile(profile);
    if (!inspect(file, "file")) {
      try {
        writeFileSync(file, profileMetadata(), { flag: "wx", flush: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !inspect(file, "file")) throw error;
      }
    }
    const state: unknown = JSON.parse(readFileSync(file, "utf8"));
    requireProfile(state && typeof state === "object" && "version" in state && state.version === 1, "Unsupported desktop profile version. Restore a compatible application.");
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    throw new ProfileError("Cannot initialize the desktop profile. Check access and restore valid profile metadata.");
  }
}
