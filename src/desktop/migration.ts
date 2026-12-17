import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { digest, names } from "./history.js";
import { preview, type Locations } from "./legacy.js";
import { inspect, profileMetadata, requireProfile, separate, versionFile } from "@hr-automation/platform/profile";

type Plan = ReturnType<typeof preview>;
type Files = Record<string, string>;

const mismatch = "Backup or profile changed. Preserve all folders and review recovery instructions.";
const changed = "Source or confirmation changed. Run preview again.";

function payload(plan: Plan, recovery: string) {
  const { token, fingerprint } = plan;
  return {
    "profile/profile.json": profileMetadata({ recovery, token, fingerprint }),
    "profile/config/settings.json": plan.content.settings,
    "tracker/legacy/history.jsonl": plan.content.history,
  };
}

function read(file: string) {
  requireProfile(inspect(file, "file"), mismatch);
  return readFileSync(file, "utf8");
}

function verify(folder: string, files: Files, prefix = "") {
  const expected = new Set(Object.keys(files).filter(name => name.startsWith(prefix))
    .map(name => name.slice(prefix.length).split("/")[0]));
  const actual = names(folder);
  requireProfile(expected.size === actual.length, mismatch);
  for (const name of actual) {
    requireProfile(expected.has(name), mismatch);
    const path = join(folder, name);
    const key = prefix + name;
    if (Object.hasOwn(files, key)) {
      requireProfile(inspect(path, "file") && digest(readFileSync(path)) === digest(files[key]), mismatch);
    } else verify(path, files, key + "/");
  }
}

function save(folder: string, files: Files) {
  mkdirSync(folder);
  for (const dir of ["profile", "profile/config", "tracker", "tracker/legacy"]) mkdirSync(join(folder, dir));
  for (const [key, value] of Object.entries(files)) {
    writeFileSync(join(folder, key), value, { flag: "wx", flush: true });
  }
  verify(folder, files);
}

export function applyMigration(locations: Locations, database: Buffer, token: string, guard: () => void) {
  const plan = preview(locations, database);
  requireProfile(token === plan.token, changed);
  const id = randomUUID();
  const recovery = locations.data + " Migration " + id;
  separate(recovery, locations.source);
  separate(recovery, locations.program);
  const files = payload(plan, id);
  mkdirSync(recovery);
  const backup = join(recovery, "backup");
  const ready = join(recovery, "ready");
  save(backup, files);
  save(ready, files);
  guard();
  requireProfile(preview(locations, database).token === token, changed);
  verify(backup, files);
  verify(ready, files);
  requireProfile(!inspect(locations.data, "directory"), mismatch);
  renameSync(ready, locations.data);
}

export function rollback(data: string, program: string, token: string) {
  separate(data, program);
  const marker = versionFile(join(data, "profile"));
  const state = z.object({
    version: z.literal(1),
    migration: z.object({ token: z.literal(token), recovery: z.string().regex(/^[a-f0-9-]{36}$/), fingerprint: z.string() }),
  }).safeParse(JSON.parse(read(marker)));
  requireProfile(state.success, mismatch);
  const { migration } = state.data;
  const content = {
    settings: read(join(data, "profile/config/settings.json")),
    history: read(join(data, "tracker/legacy/history.jsonl")),
  };
  requireProfile(digest(JSON.stringify([migration.fingerprint, content])) === token, mismatch);
  const recovery = data + " Migration " + migration.recovery;
  separate(recovery, program);
  const files = {
    "profile/profile.json": read(marker),
    "profile/config/settings.json": content.settings,
    "tracker/legacy/history.jsonl": content.history,
  };
  verify(join(recovery, "backup"), files);
  verify(data, files);
  const retired = join(recovery, "withdrawn");
  requireProfile(!inspect(retired, "directory"), mismatch);
  renameSync(data, retired);
}
