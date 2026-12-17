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
  signal?: AbortSignal;
  crm?: { name: string; batch?: string };
}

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
  signal?: AbortSignal;
  retryMs?: number;
  timeoutMs?: number;
  staleMs?: number;
}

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
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          log.warn(`Stealing stale lock: ${lockPath}`);
          await rm(lockPath, { force: true });
          continue;
        }
      } catch {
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
