import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

if (process.platform === "win32") {
  const tempRoot = path.resolve(tmpdir()).toLowerCase() + path.sep;
  const tolerated = new Set(["EPERM", "EBUSY", "ENOTEMPTY"]);

  const isTolerable = (target: fs.PathLike, opts: fs.RmOptions | undefined, err: unknown): boolean => {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (!code || !tolerated.has(code)) return false;
    if (!opts?.recursive || !opts.force) return false;
    const resolved = path.resolve(String(target)).toLowerCase();
    return resolved.startsWith(tempRoot);
  };

  const realRmSync = fs.rmSync;
  fs.rmSync = function rmSyncTolerant(target: fs.PathLike, opts?: fs.RmOptions): void {
    try {
      realRmSync(target, opts);
    } catch (err) {
      if (!isTolerable(target, opts, err)) throw err;
    }
  };

  const realRm = fs.promises.rm;
  fs.promises.rm = async function rmTolerant(target: fs.PathLike, opts?: fs.RmOptions): Promise<void> {
    try {
      await realRm(target, opts);
    } catch (err) {
      if (!isTolerable(target, opts, err)) throw err;
    }
  };

  syncBuiltinESMExports();
}

export {};
