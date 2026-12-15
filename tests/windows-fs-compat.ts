// Windows-only test-teardown compatibility (no-op on macOS/Linux).
//
// Windows refuses to delete a file that is still open — POSIX unlinks it and
// lets the last handle drain. Many tests create a `mkdtemp` tracker root, let
// production code open SQLite connections / fs watchers inside it (memoized
// per directory by design), then `rmSync(dir, { recursive: true, force: true })`
// it in `afterEach`. On Windows that cleanup throws EPERM/EBUSY even though the
// test's own assertions all passed.
//
// This shim makes ONLY that cleanup tolerant: a recursive+force removal of a
// path INSIDE the OS temp directory that fails with EPERM/EBUSY/ENOTEMPTY is
// recorded and left behind (the OS temp dir is the operator's normal scratch
// space). Any other path, any other error, and any non-forced removal still
// throw — tests that assert on removal behavior are unaffected. Production code
// is untouched.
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
  } as typeof fs.rmSync;

  const realRm = fs.promises.rm;
  fs.promises.rm = async function rmTolerant(target: fs.PathLike, opts?: fs.RmOptions): Promise<void> {
    try {
      await realRm(target, opts);
    } catch (err) {
      if (!isTolerable(target, opts, err)) throw err;
    }
  } as typeof fs.promises.rm;

  // Propagate the patched CJS exports to ESM named imports
  // (`import { rmSync } from "node:fs"`).
  syncBuiltinESMExports();
}

export {};
