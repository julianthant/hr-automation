import { createHash, randomUUID } from "node:crypto";
import { publishFile } from "@hr-automation/platform/output";
import { execFile } from "node:child_process";
import { open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import JSZip from "jszip";
import { log } from "@hr-automation/tracker/log";

const execFileAsync = promisify(execFile);

export interface ZipFolderOptions {
  /** Abort signal — forwarded to the `zip` child process. */
  signal?: AbortSignal;
  crm?: { name: string; batch?: string };
}

/**
 * Append a folder into a zip archive, creating the archive if it does not yet
 * exist. The folder is stored by its **basename** (so the archive contains
 * `<folderName>/...`, not the absolute path), by running `zip` from the
 * folder's parent directory.
 *
 * Uses the system `zip` binary (present on macOS at `/usr/bin/zip`); the repo
 * intentionally carries no archive dependency. `zip` is append-by-default: a
 * second call with the same archive adds to it rather than replacing it, which
 * is how a pool of workers builds one combined archive (serialize the calls
 * with {@link withFileLock} — concurrent writes to one archive corrupt it).
 *
 * Windows ships no `zip` binary, so on win32 the same contract (store by
 * basename, append into an existing archive) is implemented in-process with
 * JSZip — see {@link zipFolderIntoWithJsZip}.
 *
 * Fails loud: a missing `zip` binary or a non-zero exit throws.
 */
export async function zipFolderInto(
  archivePath: string,
  folderPath: string,
  opts: ZipFolderOptions = {},
): Promise<void> {
  if (opts.crm || process.platform === "win32") {
    await zipFolderIntoWithJsZip(archivePath, folderPath, opts);
    return;
  }
  const cwd = dirname(folderPath);
  const folderName = basename(folderPath);
  try {
    // -r recurse, -q quiet. Relative folderName + cwd → stored path is the
    // folder name only. Absolute archivePath is written regardless of cwd.
    await execFileAsync("zip", ["-r", "-q", archivePath, folderName], {
      cwd,
      signal: opts.signal,
    });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") {
      throw new Error(
        `zip binary not found — cannot archive "${folderName}". Install zip or add an archive dependency.`,
        { cause: err },
      );
    }
    throw new Error(`zip failed for "${folderName}" → ${archivePath}: ${e.message}`, { cause: err });
  }
}

/**
 * Windows implementation of {@link zipFolderInto}: load the existing archive
 * (if any), add every file under `folderPath` as `<folderName>/<relative path>`
 * (forward slashes, like Info-ZIP), and replace the archive atomically via a
 * temp file + rename so a crash never leaves a half-written zip. Callers still
 * serialize concurrent appends with {@link withFileLock}.
 *
 * Fails loud: an unreadable/corrupt existing archive, a missing folder, or a
 * write failure throws with the folder and archive named.
 */
async function zipFolderIntoWithJsZip(
  archivePath: string,
  folderPath: string,
  opts: ZipFolderOptions,
): Promise<void> {
  const folderName = opts.crm?.name ?? basename(folderPath);
  const comment = opts.crm?.batch ? createHash("sha256").update(opts.crm.batch).digest("hex") : undefined;
  let append = false;
  try {
    opts.signal?.throwIfAborted();
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(await readFile(archivePath));
      append = true;
      if (opts.crm && (!comment || !("comment" in zip) || zip.comment !== comment ||
          Object.keys(zip.files).some(key => key.toLowerCase().startsWith(folderName.toLowerCase() + "/")))) {
        throw new Error("A different archive or person folder already exists. Keep the original and review before retrying.");
      }
    } catch (err) {
      // A missing archive is the expected "first append creates it" case.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      zip = new JSZip();
    }

    const addDir = async (abs: string, rel: string): Promise<void> => {
      zip.folder(rel);
      for (const entry of await readdir(abs, { withFileTypes: true })) {
        opts.signal?.throwIfAborted();
        const childAbs = join(abs, entry.name);
        const childRel = `${rel}/${entry.name}`;
        if (entry.isDirectory()) await addDir(childAbs, childRel);
        else if (entry.isFile()) zip.file(childRel, await readFile(childAbs));
        else throw new Error(`unsupported entry type (not a file or folder): ${childAbs}`);
      }
    };
    await addDir(folderPath, folderName);

    const data = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", comment });
    opts.signal?.throwIfAborted();
    const tmp = archivePath + ".tmp-" + randomUUID();
    await writeFile(tmp, data, { flag: "wx", flush: true });
    try {
      opts.signal?.throwIfAborted();
      if (append) await rename(tmp, archivePath);
      else publishFile(tmp, archivePath);
    } finally {
      await rm(tmp, { force: true });
    }
  } catch (err) {
    throw new Error(
      `zip failed for "${folderName}" → ${archivePath}: ${(err as Error).message}`,
      { cause: err },
    );
  }
}

export interface FileLockOptions {
  /** Abort signal — rejects the acquire loop. */
  signal?: AbortSignal;
  /** Poll interval while the lock is held by someone else (ms). */
  retryMs?: number;
  /** Give up acquiring after this long and throw (ms). */
  timeoutMs?: number;
  /** Treat a lock file older than this as abandoned and steal it (ms). */
  staleMs?: number;
}

/**
 * Run `fn` while holding an exclusive cross-process lock represented by a
 * lock file at `lockPath`. The lock is acquired by atomically creating the
 * file with the `wx` flag (fails if it already exists); held locks are polled
 * until free, a `staleMs`-old lock is stolen (covers a crashed holder), and a
 * `timeoutMs` ceiling fails loud rather than waiting forever. Always released
 * (file removed) in `finally`.
 */
export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  opts: FileLockOptions = {},
): Promise<T> {
  const retryMs = opts.retryMs ?? 150;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const staleMs = opts.staleMs ?? 120_000;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    opts.signal?.throwIfAborted();
    try {
      const handle = await open(lockPath, "wx");
      await handle.close();
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      // Held by someone else — steal if abandoned, else wait.
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          log.warn(`Stealing stale lock: ${lockPath}`);
          await rm(lockPath, { force: true });
          continue;
        }
      } catch {
        // Lock vanished between open and stat — retry immediately.
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out acquiring lock after ${timeoutMs}ms: ${lockPath}`, { cause: err });
      }
      await sleep(retryMs, opts.signal);
    }
  }

  try {
    return await fn();
  } finally {
    await rm(lockPath, { force: true });
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new Error("aborted"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}
