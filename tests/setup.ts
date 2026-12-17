import { beforeEach } from "vitest";

import { __resetAllDashboardCachesForTests } from "@hr-automation/tracker/test-caches";

beforeEach(() => {
  __resetAllDashboardCachesForTests();
});
