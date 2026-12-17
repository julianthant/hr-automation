import type { Database } from "@hr-automation/platform/sqlite";
import { openStateDb } from "../state/db.js";

export interface DashboardScope {
  dir: string;
  stateDb: Database;
  projectionReady?: boolean;
  screenshotsDir?: string;
  repoRoot?: string;
}

export function getProjectionDb(deps: DashboardScope): Database | undefined {
  if (deps.projectionReady === false || !deps.stateDb) return undefined;
  return openStateDb(deps.dir);
}
