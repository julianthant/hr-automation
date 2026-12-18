import { isDashboardInputRunWorkflow, type DashboardInputRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";
import type { RunDraft } from "./run-launch.js";
import { ONBOARDING_HIRE_MODES, type OnboardingHireMode } from "./inputs/onboarding.js";
import { defaultPersonLookupCrmCheck, PERSON_LOOKUP_MODES, type PersonLookupMode } from "./inputs/person-lookup.js";
import {
  parseCommaSeparated, parseCompUpdate, parseCrmDocDownloadInputs, parseEmployeeIds,
  parseOnboardingEmails, parsePersonLookupInputs, parsePersonLookupMatchInputs, parseProcessEidSheet,
  parseSalaryCostTransferInputs, parseWorkStudyInputs, type InputRunParseOk, type InputRunParseResult,
} from "./inputs/parsers.js";

export { parseCrmDocDownloadInputs, parsePersonLookupInputs, parsePersonLookupMatchInputs, parseProcessEidSheet };

export interface InputRunMode {
  key: PersonLookupMode | OnboardingHireMode;
  parseInput: (raw: string) => InputRunParseResult;
  crmCheckDefault?: boolean;
}

export interface InputRunConfig {
  parseInput: (raw: string) => InputRunParseResult;
  modes?: readonly InputRunMode[];
  supportsCrmCheck?: boolean;
  supportsDryRun?: boolean;
}

export const INPUT_RUN_REGISTRY: Record<DashboardInputRunWorkflow, InputRunConfig> = {
  separations: { parseInput: parseCommaSeparated("docId"), supportsDryRun: true },
  "person-lookup": {
    parseInput: parsePersonLookupInputs,
    supportsCrmCheck: true,
    modes: PERSON_LOOKUP_MODES.map(key => ({
      key,
      parseInput: key === "match" ? parsePersonLookupMatchInputs : parsePersonLookupInputs,
      crmCheckDefault: defaultPersonLookupCrmCheck(key),
    })),
  },
  "process-eid": { parseInput: parseProcessEidSheet },
  "oath-signature": { parseInput: parseEmployeeIds },
  "crm-doc-download": { parseInput: parseCrmDocDownloadInputs },
  onboarding: {
    parseInput: parseOnboardingEmails,
    supportsDryRun: true,
    modes: ONBOARDING_HIRE_MODES.map(key => ({ key, parseInput: parseOnboardingEmails })),
  },
  "work-study": { parseInput: parseWorkStudyInputs, supportsDryRun: true },
  "comp-update": { parseInput: parseCompUpdate, supportsDryRun: true },
  "salary-cost-transfer": { parseInput: parseSalaryCostTransferInputs, supportsDryRun: true },
  "kronos-pay-rule": { parseInput: parseEmployeeIds },
};

export function getInputRunConfig(workflow: string): InputRunConfig | undefined {
  return isDashboardInputRunWorkflow(workflow) ? INPUT_RUN_REGISTRY[workflow] : undefined;
}

export function parseRunEntries(workflow: string, raw: string, mode?: string) {
  const config = getInputRunConfig(workflow);
  if (!config) throw new Error("Workflow does not accept typed input.");
  const selected = config.modes?.find((entry) => entry.key === mode);
  if (config.modes ? !selected : mode !== undefined) throw new Error("Choose a valid input mode.");
  const single = workflow === "process-eid" || workflow === "comp-update";
  const separator = workflow === "person-lookup" ? ";" : ",";
  const pieces = single ? [raw] : raw.split(separator === ";" ? /[;\n]/ : /[,;\n]/);
  const entries: string[] = [];
  const inputs: InputRunParseOk["inputs"] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    const entry = mode === "match" || single ? piece.trim() : piece.trim().replace(/\s+/g, " ");
    if (!entry) continue;
    const parsed = (selected?.parseInput ?? config.parseInput)(entry);
    if (!parsed.ok) {
      if (mode === "match") {
        throw new Error(`Entry ${inputs.length + 1}: enter Last, First, DOB, SSN. Use x for one missing identifier.`);
      }
      throw new Error(parsed.error);
    }
    const [input] = parsed.inputs;
    if (parsed.inputs.length !== 1 || !input) throw new Error("Expected one record per entry.");
    const key = JSON.stringify(input);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
    inputs.push(input);
  }
  return { entries, inputs, normalized: entries.join(separator + " ") };
}

export function applyInputRunOptions(
  inputs: Array<Record<string, unknown>>,
  options: { mode?: string; crmCheck?: boolean; dryRun?: boolean },
): Array<Record<string, unknown>> {
  return inputs.map((input) => ({
    ...input,
    ...(options.mode ? { mode: options.mode } : {}),
    ...(typeof options.crmCheck === "boolean" ? { crmCheck: options.crmCheck } : {}),
    ...(options.dryRun ? { dryRun: true } : {}),
  }));
}

export function parseTypedRunInputs(draft: Extract<RunDraft, { kind: "new" }>) {
  const { workflow, text, mode, dryRun, crmCheck } = draft;
  const config = getInputRunConfig(workflow);
  if (!config) throw new Error("This workflow does not accept typed runs.");
  if ((dryRun && !config.supportsDryRun) ||
      Boolean(config.supportsCrmCheck) !== (crmCheck !== undefined)) {
    throw new Error("These options are unavailable for this workflow.");
  }
  const { inputs } = parseRunEntries(workflow, text, mode);
  return applyInputRunOptions(inputs, { mode, crmCheck, dryRun });
}
