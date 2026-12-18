import { exec } from "node:child_process";
import { log } from "@hr-automation/tracker/log";

function shellEscape(s: string): string {
  return s.replace(/'/g, "'\\''");
}

function appleScriptEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, " ");
}

export async function notify(title: string, body: string): Promise<void> {
  if (process.platform !== "darwin") {
    log.warn(`notify (non-darwin, skipped): ${title} — ${body}`);
    return;
  }
  const safeTitle = shellEscape(appleScriptEscape(title));
  const safeBody = shellEscape(appleScriptEscape(body));
  const script = `display notification "${safeBody}" with title "${safeTitle}"`;
  const cmd = `osascript -e '${script}'`;
  await new Promise<void>((resolve) => {
    exec(cmd, (err) => {
      if (err) {
        log.warn(`notify failed (osascript): ${err.message}`);
      }
      resolve();
    });
  });
}
