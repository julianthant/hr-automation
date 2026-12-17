import { existsSync, type watch as fsWatch } from "node:fs";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";

export function createWatcher(file: string, watchFile: typeof fsWatch, checkFile: () => void) {
  let finalized = false;
  let watcher: ReturnType<typeof fsWatch> | undefined;
  let watcherCreationFailed = false;
  let watcherCreationRetryAt = 0;
  const maybeCreateWatcher = (): void => {
    if (finalized || watcher || !existsSync(file)) return;
    const now = Date.now();
    if (watcherCreationFailed && now < watcherCreationRetryAt) return;
    try {
      const active = watchFile(file, { persistent: false }, () => checkFile());
      watcher = active;
      active.on("error", err => {
        if (finalized || watcher !== active) return;
        watcher = undefined;
        active.close();
        watcherCreationFailed = true;
        watcherCreationRetryAt = Date.now() + 30_000;
        log.warn(`watch-child-runs: fsWatch failed for ${file}, polling continues: ${errorMessage(err)}`);
      });
      watcherCreationFailed = false;
      watcherCreationRetryAt = 0;
    } catch (err) {
      watcherCreationFailed = true;
      watcherCreationRetryAt = now + 30_000;
      log.warn(`watch-child-runs: fsWatch creation failed for ${file}: ${errorMessage(err)}`);
    }
  };
  return {
    start: maybeCreateWatcher,
    close() {
      finalized = true;
      try { watcher?.close(); } catch (err) {
        log.warn("Child watcher close failed: " + errorMessage(err));
      }
    },
  };
}
