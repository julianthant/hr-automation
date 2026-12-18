import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { resolveOperatorPaths } from "@hr-automation/platform/paths";
import { OperatorSettingsOverrideSchema } from "@hr-automation/tracker/settings/schema";
import { operatorSettingsFile, rostersDir, sharepointDir } from "@hr-automation/tracker/paths";
import { checkPathParts, inspect, requireProfile, separate } from "@hr-automation/platform/profile";
import { digest, names, readHistory } from "./history.js";

export interface Locations {
  source: string;
  home: string;
  program: string;
  data: string;
  drives?: string;
}

const badSettings = "Invalid legacy settings. Check the schema and local path references.";
const conflict = "Desktop data already exists. Quit the app and preserve the entire existing profile separately.";

function verifyLocations({ source, program, data, home }: Locations) {
  separate(source, program);
  separate(source, data);
  separate(data, program);
  requireProfile(!inspect(data, "directory"), conflict);
  requireProfile(inspect(source, "directory") && inspect(home, "directory"), "Choose an existing local installation.");
}

function reference(locations: Locations, base: string, value: string, kind: "directory" | "file") {
  const normalized = value.replaceAll("/", sep);
  checkPathParts(normalized);
  requireProfile(isAbsolute(normalized) || !normalized.includes(":"), badSettings);
  if (process.platform === "win32" && isAbsolute(normalized)) requireProfile(/^[a-z]:\\/i.test(normalized), badSettings);
  const file = resolve(base, normalized);
  if (locations.drives) requireProfile(locations.drives.includes(file[0].toUpperCase()), badSettings);
  separate(file, locations.program);
  separate(file, locations.data);
  requireProfile(!/(?:^|[\\/])(?:\.auth|\.env|private|duo-autopilot|browser|cookies|\.git)(?:[\\/.]|$)/i.test(file), badSettings);
  requireProfile(!/[?=#]|(?:password|token|secret|api[_-]?key)\s*:/i.test(file), badSettings);
  const exists = inspect(file, kind);
  if (kind === "directory") {
    separate(file, join(locations.source, ".tracker"));
    separate(file, join(locations.source, "config"));
  }
  return { file, exists };
}

function settingsPlan(locations: Locations, inputs: string[]) {
  const { source, home } = locations;
  const file = operatorSettingsFile(source);
  const configured = inspect(file, "file");
  const raw = configured ? readFileSync(file, "utf8") : "{}";
  inputs.push(digest(raw));
  const result = OperatorSettingsOverrideSchema.safeParse(JSON.parse(raw));
  requireProfile(result.success, badSettings);
  const { urls, features, ...settings } = result.data;
  requireProfile(/^[\p{L}\p{M} .,'’()-]*$/u.test(settings.operator?.timekeeperName ?? ""), badSettings);
  const paths = settings.paths ?? {};
  delete paths.workspaceDir;
  const legacy = resolveOperatorPaths({ project: source, home, settings: paths });
  let outputs = 0;
  for (const key of ["reportsDir", "downloadsDir", "onboardingDocsDir"] as const) {
    const output = reference(locations, source, legacy[key], "directory");
    if (output.exists) outputs++;
    if (paths[key]) paths[key] = output.file;
  }
  const workbook = reference(locations, source, legacy.i9CheckTrackerPath, "file");
  requireProfile(/\.xlsx$/i.test(workbook.file) && !inspect(workbook.file + ".lock", "file"), badSettings);
  if (workbook.exists || paths.i9CheckTrackerPath) paths.i9CheckTrackerPath = workbook.file;
  let missing = 0;
  for (const key of ["i9ActionHistoryPath", "electionsCsv"] as const) {
    const value = paths[key];
    if (!value) continue;
    const input = reference(locations, key === "electionsCsv" ? source : legacy.dataRostersDir, value, "file");
    separate(input.file, workbook.file);
    if (!input.exists) missing++;
    paths[key] = input.file;
  }
  if (Object.keys(paths).length) settings.paths = paths;
  const safe = OperatorSettingsOverrideSchema.parse(settings);
  return {
    settings: JSON.stringify(safe, null, 2) + "\n",
    summary: { configured, outputs, workbook: workbook.exists, missing, urls: !!urls, features: !!features },
  };
}

function discovery({ source, home, data }: Locations, tracker: string) {
  const rosters = [join(source, "data", "rosters"), rostersDir(tracker), sharepointDir(tracker)]
    .flatMap(folder => names(folder)).filter(name => /\.(xlsx|csv)$/i.test(name)).length;
  const browsers = ["Profile", "browser", "WebView2", "ukg_session", "ukg_session_sep"]
    .some(name => inspect(join(source, name), "directory")) ||
    inspect(resolve(data, "../HR-Automation/development/Profile"), "directory") ||
    names(home).some(name => /^ukg_session(?:_|$)/i.test(name));
  return { rosters, browsers };
}

export function preview(locations: Locations, database: Buffer) {
  verifyLocations(locations);
  const tracker = join(locations.source, ".tracker");
  const inputs = [digest(locations.source), digest(locations.data), digest(database)];
  const { settings, summary } = settingsPlan(locations, inputs);
  requireProfile(summary.configured || inspect(tracker, "directory"), "No legacy settings or tracker found.");
  const history = readHistory(tracker, database, inputs);
  const report = { ...summary, ...discovery(locations, tracker), runs: history.length, database: database.length > 0 };
  const content = { settings, history: history.join("") };
  const fingerprint = digest(JSON.stringify([inputs, report]));
  const token = digest(JSON.stringify([fingerprint, content]));
  return { content, report, fingerprint, token };
}
