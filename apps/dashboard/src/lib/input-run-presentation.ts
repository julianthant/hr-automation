import { INPUT_RUN_REGISTRY, type InputRunConfig, type InputRunMode } from "@hr-automation/contracts/input-run-registry";
import { DASHBOARD_INPUT_RUN_WORKFLOWS, type DashboardInputRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";

interface InputHints {
  placeholder: string;
  modesLabel?: string;
  sharedModeInput?: boolean;
  dryRunDescription?: string;
}

interface ModeHints {
  label: string;
  placeholder: string;
  note: string;
}

export interface InputRunPresentation extends InputRunConfig, InputHints {
  modes?: readonly (InputRunMode & ModeHints)[];
}

const ONBOARDING_PLACEHOLDER = "Enter emails, comma-separated (e.g. alex@example.invalid, casey@example.invalid)";
const PERSON_PLACEHOLDER = "Enter EIDs or names, semicolon-separated (e.g. 10873698; Battistessa, Johnnie)";
const EID_PLACEHOLDER = "Enter EIDs, comma-separated (e.g. 10873611, 10873075)";

const hints: Record<DashboardInputRunWorkflow, InputHints> = {
  separations: { placeholder: "Enter doc IDs, comma-separated (e.g. 3930, 3929)" },
  "person-lookup": { placeholder: PERSON_PLACEHOLDER },
  "process-eid": { placeholder: "Roster worksheet label (e.g. Onboarding) or a full path to a roster .xlsx/.csv" },
  "oath-signature": { placeholder: EID_PLACEHOLDER },
  "crm-doc-download": { placeholder: "Enter EIDs or emails, comma-separated (e.g. 10873611, alex@example.invalid)" },
  onboarding: { placeholder: ONBOARDING_PLACEHOLDER, sharedModeInput: true, modesLabel: "Hire type" },
  "work-study": { placeholder: "EID MM/DD/YYYY, …" },
  "comp-update": { placeholder: "Enter an Empl ID" },
  "salary-cost-transfer": {
    placeholder: "EID MM/DD/YYYY POS #",
    dryRunDescription: "Search payroll and stop before creating a draft.",
  },
  "kronos-pay-rule": { placeholder: EID_PLACEHOLDER },
};

const modeHints: Record<InputRunMode["key"], ModeHints> = {
  search: {
    label: "Search",
    placeholder: PERSON_PLACEHOLDER,
    note: "Person Org search; CRM check is on by default.",
  },
  match: {
    label: "Match",
    placeholder: "Last, First, DOB, SSN; use x when DOB or SSN is unavailable",
    note: "HR-Tasks rehire match; CRM check is off by default.",
  },
  "new-hire": {
    label: "New hire",
    placeholder: ONBOARDING_PLACEHOLDER,
    note: "Creates the I-9 profile, then files the UC_FULL_HIRE Smart HR hire.",
  },
  rehire: {
    label: "Rehire",
    placeholder: ONBOARDING_PLACEHOLDER,
    note: "Existing UCPath person: skips the I-9 and files a UC_CONC_HIRE concurrent hire on their Empl ID.",
  },
};

const presentations = new Map<string, InputRunPresentation>(DASHBOARD_INPUT_RUN_WORKFLOWS.map(workflow => {
  const config = INPUT_RUN_REGISTRY[workflow];
  return [workflow, {
    ...config,
    ...hints[workflow],
    modes: config.modes?.map(mode => ({ ...mode, ...modeHints[mode.key] })),
  }];
}));

export function getInputRunPresentation(workflow: string): InputRunPresentation | undefined {
  return presentations.get(workflow);
}
