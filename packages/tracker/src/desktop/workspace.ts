import { randomUUID } from "node:crypto";
import { accessSync, constants, linkSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { desktopPaths, resolveOperatorPaths, workspacePaths } from "@hr-automation/platform/paths";
import type { OperatorSettingsOverride } from "@hr-automation/domain/settings/types";
import { readOperatorSettingsFileState, readOperatorSettingsOverride } from "../settings/store.js";
import { inspect, requireProfile, separate } from "@hr-automation/platform/profile";

declare const __HRAUTO_STAGED__: boolean;

export const desktop = typeof __HRAUTO_STAGED__ === "undefined" ? undefined : {
  data: process.env.HRAUTO_DESKTOP_DATA!,
  program: dirname(process.execPath),
  drives: process.env.HRAUTO_FIXED_DRIVES,
};

export interface DesktopLocation {
  data: string;
  program: string;
  drives?: string;
}

type Paths = NonNullable<OperatorSettingsOverride["paths"]>;
type Locations = ReturnType<typeof resolveOperatorPaths>;
export type WorkspaceFolder = keyof ReturnType<typeof workspacePaths>;
export const unavailable = "Choose an available, writable local workspace in Settings > General.";

export function workspaceRoot({ data }: DesktopLocation, paths?: Paths) {
  return paths?.workspaceDir || join(data, "workspace");
}

function verifyRoot(location: DesktopLocation, root: string, existing: boolean) {
  const { data, program, drives } = location;
  if (drives) requireProfile(drives.includes(root[0]?.toUpperCase()), unavailable);
  if (relative(join(data, "workspace"), root)) separate(data, root);
  separate(program, root);
  separate(join(dirname(program), "HR Automation Browsers"), root);
  requireProfile(!/(?:^|[\\/])(?:\.auth|\.git|\.tracker|duo-autopilot|private)(?:[\\/]|$)/i.test(root), unavailable);
  requireProfile(inspect(root, "directory") || !existing, unavailable);
}

function probe(directory: string) {
  const file = join(directory, ".hr-check-" + randomUUID());
  const copy = file + ".link";
  writeFileSync(file, "", { flag: "wx" });
  try {
    linkSync(file, copy);
    unlinkSync(copy);
  } finally {
    unlinkSync(file);
  }
}

export function checkDirectory(dir: string, write: boolean, checked = new Set<string>()) {
  let parent = dir;
  while (!inspect(parent, "directory")) parent = dirname(parent);
  if (checked.has(parent)) return;
  checked.add(parent);
  accessSync(parent, constants.R_OK | constants.W_OK);
  if (write) probe(parent);
}

export function verifyWorkspace(location: DesktopLocation, paths?: Paths, write = false, folder?: WorkspaceFolder) {
  const root = workspaceRoot(location, paths);
  try {
    verifyRoot(location, root, Boolean(paths?.workspaceDir));
    const files = workspacePaths(root);
    const directories = folder ? [files[folder]] : [root, ...Object.values(files)];
    const checked = new Set<string>();
    for (const path of directories) checkDirectory(path, write, checked);
    return root;
  } catch {
    throw new Error(unavailable);
  }
}

function existingWorkbook(path: string) {
  return inspect(path, "file") ? path : undefined;
}

export function packagedFiles(location: DesktopLocation, settings: Paths = {}, workbook?: string) {
  const { data } = location;
  const { tracker, browser } = desktopPaths(data);
  const paths = resolveOperatorPaths({
    project: data, home: browser, settings, trackerDir: tracker, workspace: workspaceRoot(location, settings), workbook,
  });
  return {
    ...paths,
    get i9CheckTrackerPath() {
      if (workbook || settings.i9CheckTrackerPath || settings.reportsDir) return paths.i9CheckTrackerPath;
      return existingWorkbook(join(data, "data", "reports", "i9-check-tracker.xlsx")) || paths.i9CheckTrackerPath;
    },
  };
}

export const workbookConflict = "This folder contains an I-9 tracker. Confirm the authoritative workbook before switching.";

export function changeWorkspace(location: DesktopLocation, paths: Paths, selected: string): Paths {
  const next = { ...paths, workspaceDir: selected };
  verifyWorkspace(location, next, true);
  if (!paths.i9CheckTrackerPath && !paths.reportsDir) {
    const prior = packagedFiles(location, paths).i9CheckTrackerPath;
    const future = packagedFiles(location, next).i9CheckTrackerPath;
    if (relative(prior, future)) {
      if (existingWorkbook(prior)) next.i9CheckTrackerPath = prior;
      else requireProfile(!existingWorkbook(future), workbookConflict);
    }
  }
  return next;
}

export function currentFiles(fallback: Locations) {
  if (!desktop) return fallback;
  const state = readOperatorSettingsFileState();
  return packagedFiles(desktop, state.state === "valid" ? state.override.paths : undefined, process.env.I9_CHECK_TRACKER_PATH);
}

export function workspaceRosters(tracker: string) {
  if (!desktop || relative(resolve(tracker), desktopPaths(desktop.data).tracker)) return;
  const paths = readOperatorSettingsOverride()?.paths;
  const root = workspaceRoot(desktop, paths);
  try {
    verifyRoot(desktop, root, Boolean(paths?.workspaceDir));
    const { dataRostersDir } = workspacePaths(root);
    if (inspect(dataRostersDir, "directory")) return dataRostersDir;
  } catch {
    return;
  }
}

export function prepareFolder(folder?: WorkspaceFolder) {
  if (!desktop) throw new Error(unavailable);
  const paths = readOperatorSettingsOverride()?.paths;
  const root = workspaceRoot(desktop, paths);
  const target = folder ? packagedFiles(desktop, paths)[folder] : root;
  if (!folder || target === workspacePaths(root)[folder]) verifyRoot(desktop, root, Boolean(paths?.workspaceDir));
  inspect(resolve(target), "directory");
  mkdirSync(target, { recursive: true });
  return resolve(target);
}

export function workspaceStatus(override: OperatorSettingsOverride | null, native: boolean) {
  if (!desktop) return;
  const path = workspaceRoot(desktop, override?.paths);
  try {
    verifyWorkspace(desktop, override?.paths);
    return { path, native, available: true };
  } catch {
    return { path, native, available: false };
  }
}
