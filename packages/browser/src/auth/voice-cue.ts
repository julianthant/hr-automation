import { exec } from "node:child_process";

const COOLDOWN_MS = 30_000;

const ENV_FLAG = "HR_AUTOMATION_VOICE_CUES";

export type ExecFn = (cmd: string) => void;

const defaultExec: ExecFn = (cmd) => {
  try {
    exec(cmd, { timeout: 2_000 }, () => {
    });
  } catch { return }
};

export function createCueDuo(opts: {
  execFn?: ExecFn;
  platform?: NodeJS.Platform;
  envFlagValue?: string | undefined;
  now?: () => number;
} = {}): (systemId: string) => Promise<void> {
  const execFn = opts.execFn ?? defaultExec;
  const platform = opts.platform ?? process.platform;
  const envFlagValue = opts.envFlagValue ?? process.env[ENV_FLAG];
  const now = opts.now ?? Date.now;

  const lastCueAt = new Map<string, number>();

  return async function cueDuo(systemId: string): Promise<void> {
    try {
      if (platform !== "darwin") return;
      if (envFlagValue !== "1") return;

      const last = lastCueAt.get(systemId) ?? 0;
      if (now() - last < COOLDOWN_MS) return;
      lastCueAt.set(systemId, now());

      const safe = systemId.replace(/[^A-Za-z0-9 \-_]/g, "");
      execFn(`say "Duo for ${safe}"`);
    } catch { return }
  };
}

const defaultInstance = createCueDuo({ envFlagValue: "1" });

export async function cueDuo(systemId: string): Promise<void> {
  if (process.env[ENV_FLAG] !== "1") return;
  return defaultInstance(systemId);
}
