import { createContext, useContext } from "react";
import type { RunTarget } from "@hr-automation/contracts/run-launch";

export interface LaunchRequest {
  workflow: string;
  source?: RunTarget;
}

export const RunLaunchContext = createContext<(request: LaunchRequest) => void>(() => {
  throw new Error("Run launcher is unavailable.");
});

export function useRunLauncher() {
  return useContext(RunLaunchContext);
}
