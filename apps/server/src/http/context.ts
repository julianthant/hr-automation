import type { DashboardServices } from "../server.js";
import type { DashboardAccessPolicy } from "./security.js";

export interface DashboardHonoDeps {
  services: DashboardServices;
  dir: string;
  workflow?: string;
  staticDir?: string;
  accessPolicy?: DashboardAccessPolicy;
}

export function getDefaultWorkflow(deps: DashboardHonoDeps): string {
  return deps.workflow ?? "onboarding";
}
