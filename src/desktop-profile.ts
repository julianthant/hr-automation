import { isAbsolute } from "node:path";
import { desktopPaths } from "@hr-automation/platform/paths";
import { initializeProfile } from "@hr-automation/platform/profile";

const data = process.env.HRAUTO_DESKTOP_DATA;
if (!data || !isAbsolute(data)) throw new Error("Start the packaged app through HRAutomation.exe.");
export const paths = desktopPaths(data);
if (process.env.HRAUTO_TRACKER_DIR !== paths.tracker || process.cwd() !== paths.profile) {
  throw new Error("The desktop profile or tracker path is inconsistent. Restart HRAutomation.exe.");
}
initializeProfile(paths.profile);
