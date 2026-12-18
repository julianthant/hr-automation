import { log } from "@hr-automation/tracker/log";

export interface EmployeeElectionData {
  employeeName: string;
  employeeId: string;
  unionCode: string;
  payRuleInUKG: string;
  currentElection: string;
  newElection: string;
  timekeepingSystem: string;
  alreadyUpdated: string;
}

export type PayRuleAction =
  | {
    action: "change";
    currentPayRule: string;
    newPayRule: string;
    oldCode: "CT" | "OT";
    newCode: "CT" | "OT";
    reason: string;
  }
  | { action: "skip"; reason: string };

export function payRuleElectionCode(payRule: string): "CT" | "OT" | null {
  if (!payRule || payRule.startsWith("N/A")) return null;
  if (payRule.includes("-CT-")) return "CT";
  if (payRule.includes("-OT-")) return "OT";
  return null;
}

const DEFAULTS_TO_OT = new Set(["HX", "CX", "SV", "SX", "RP"]);

const PREVIOUS_CONTINUES = new Set(["RX", "TX", "K6"]);

export function normalizeElection(raw: string): "CASH" | "CT" | "NONE" | "BLANK" | "UNKNOWN" {
  const trimmed = raw.trim();
  if (trimmed === "") return "BLANK";
  const lower = trimmed.toLowerCase();
  if (lower === "cash" || lower === "switch to cash") return "CASH";
  if (lower === "ct" || lower === "comp time") return "CT";
  if (lower === "none") return "NONE";
  log.warn(`[Kronos Pay Rule] Unrecognized election value: "${raw}" — skipping (fix the roster CSV)`);
  return "UNKNOWN";
}

export function deriveNewPayRule(currentPayRule: string, targetElection: "OT" | "CT"): string {
  if (targetElection === "OT") {
    if (!currentPayRule.includes("-CT-")) {
      throw new Error(
        `[Kronos Pay Rule] Cannot swap to OT: pay rule "${currentPayRule}" does not contain "-CT-"`,
      );
    }
    return currentPayRule.replace("-CT-", "-OT-");
  }
  if (!currentPayRule.includes("-OT-")) {
    throw new Error(
      `[Kronos Pay Rule] Cannot swap to CT: pay rule "${currentPayRule}" does not contain "-OT-"`,
    );
  }
  return currentPayRule.replace("-OT-", "-CT-");
}

export function determinePayRuleAction(employee: EmployeeElectionData): PayRuleAction {
  const { payRuleInUKG, unionCode, alreadyUpdated } = employee;

  if (!payRuleInUKG || payRuleInUKG.startsWith("N/A")) {
    return { action: "skip", reason: "Not in UKG" };
  }

  if (alreadyUpdated.toLowerCase() === "yes") {
    return { action: "skip", reason: "Already updated" };
  }

  const hasCT = payRuleInUKG.includes("-CT-");
  const hasOT = payRuleInUKG.includes("-OT-");
  if (!hasCT && !hasOT) {
    return { action: "skip", reason: `Pay rule format not recognized: ${payRuleInUKG}` };
  }
  const currentType: "CT" | "OT" = hasCT ? "CT" : "OT";

  const normalized = normalizeElection(employee.newElection);
  let targetType: "OT" | "CT";

  switch (normalized) {
    case "CASH":
      targetType = "OT";
      break;
    case "CT":
      targetType = "CT";
      break;
    case "NONE":
      return { action: "skip", reason: "Employee elected NONE — no change" };
    case "UNKNOWN":
      return {
        action: "skip",
        reason: `Unrecognized election value "${employee.newElection}" — fix the roster CSV`,
      };
    case "BLANK": {
      if (DEFAULTS_TO_OT.has(unionCode)) {
        targetType = "OT";
      } else if (PREVIOUS_CONTINUES.has(unionCode)) {
        return {
          action: "skip",
          reason: `No new election — ${unionCode} previous election continues`,
        };
      } else {
        return { action: "skip", reason: `Unknown union code: ${unionCode}` };
      }
      break;
    }
  }

  if (currentType === targetType) {
    return { action: "skip", reason: `Already on ${targetType} — no change needed` };
  }

  const newPayRule = deriveNewPayRule(payRuleInUKG, targetType);
  const reason = normalized === "BLANK"
    ? `No new election — ${unionCode} defaults to OT`
    : `Employee elected ${normalized}`;

  return {
    action: "change",
    currentPayRule: payRuleInUKG,
    newPayRule,
    oldCode: currentType,
    newCode: targetType,
    reason,
  };
}
