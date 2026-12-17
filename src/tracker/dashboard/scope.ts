import type { AccountVault } from "../../utils/account.js";
import type { Database } from "../../infra/sqlite/index.js";
import { openStateDb } from "../state/db.js";

export interface DashboardScope {
  accountVault?: () => AccountVault;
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
