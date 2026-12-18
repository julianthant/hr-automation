import { prefetchFormTypes } from "./useFormTypes.js";
import { prefetchRosters } from "./useRosters.js";
import { toast } from "@/lib/notify";

interface PreflightCheck {
  name: string;
  passed: boolean;
  detail: string;
}

const SS_KEY = "preflight:lastFailureSig";

export async function prepareDashboard(signal: AbortSignal) {
  if (signal.aborted) return;
  prefetchRosters();
  prefetchFormTypes();
  try {
    const response = await fetch("/api/preflight", { signal });
    const { checks } = await response.json() as { checks: PreflightCheck[] };
    if (signal.aborted) return;
    const failed = checks.filter((c) => !c.passed);
    if (failed.length === 0) return; // pass → silent

    const sig = failed.map((c) => c.name).sort().join("|");
    try {
      if (sessionStorage.getItem(SS_KEY) === sig) return;
      sessionStorage.setItem(SS_KEY, sig);
    } catch {
      // sessionStorage may be blocked (private mode) — fall through
      // and just toast every reload in that case.
    }

    toast.warning(
      `Startup check: ${failed.length} issue${failed.length === 1 ? "" : "s"} found`,
      {
        description: failed.map((c) => c.detail).join(" · "),
        duration: 10_000,
      },
    );
  } catch {
    return;
  }
}
