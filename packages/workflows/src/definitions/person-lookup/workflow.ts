import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { loginToUCPath, loginToACTCrm } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import { buildOperatorSubject, operatorSubjectData } from "@hr-automation/domain/operator-subject";
import { rootQueueTitleData } from "@hr-automation/domain/queue-title";
import { personLookupStatusExtensions } from "@hr-automation/domain/person-lookup-status";
import {
  deriveActiveCheckOutcome,
  deriveCrmOnlyCheckOutcome,
  resolvePersonLookupForEidLookup,
  systemPresence,
  type ActiveCheckOutcome,
} from "../../shared/person-lookup/outcome.js";
import { lookupPersonInUcpath } from "../../shared/person-lookup/lookup.js";
import {
  parsePersonOrgNameInput as parseNameInput,
  type EidResult,
} from "@hr-automation/systems/ucpath/person-org-summary";
import {
  searchCrmByName,
  searchCrmByEidOrName,
  pickCrmStartDate,
  pickCrmRecord,
  datesWithinDays,
  type CrmRecord,
} from "../../shared/person-lookup/crm-search.js";
import {
  normalizeName,
  parseLastFirstName,
  toLastFirstName,
  displayPersonName,
} from "@hr-automation/domain/identity/person-name";
import { prepareNames } from "./name-batch.js";
import { searchPerson } from "@hr-automation/systems/ucpath/navigate";
import { handlePersonMatch } from "./match.js";
import {
  PersonLookupItemSchema,
  derivePersonLookupItemId,
  displayPersonLookupInput,
  isEidInput,
  isMatchInput,
  resolvePersonLookupCrmCheck,
  resolvePersonLookupMode,
  type PersonLookupItem,
  type PersonLookupSearchInput,
} from "@hr-automation/contracts/inputs/person-lookup";

export interface LookupResult {
  name: string;
  found: boolean;
  sdcmpResults: EidResult[];
  error?: string;
}

const steps = ["searching", "cross-verification", "active-status", "crm-dates"] as const;

function dataString(...values: unknown[]): string {
  for (const v of values) {
    if (v === null || v === undefined) continue;
    return typeof v === "string" ? v : "";
  }
  return "";
}

export const PERSON_LOOKUP_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  memberRow: {
    titleSource: "person",
  },
  delegation: {
    ...DEFAULT_WORKFLOW_RUNTIME_POLICY.delegation,
    alwaysOperationDelegatedMembers: true,
  },
};

async function searchingStep<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
  input: PersonLookupSearchInput,
): Promise<EidResult[]> {
  const page = await ctx.page("ucpath");

  if (isEidInput(input)) {
    let lookup: Awaited<ReturnType<typeof lookupPersonInUcpath>>;
    try {
      lookup = await lookupPersonInUcpath(page, { kind: "by-eid", emplId: input.emplId });
    } catch (err) {
      log.error(`searchByEid failed for "${input.emplId}": ${errorMessage(err)}`);
      ctx.updateData({ emplId: input.emplId, hrStatus: "Error" });
      await ctx.captureAndStampScreenshot(
        "UCPath EID search failed",
        "personOrgSearchScreenshot",
        { systems: ["ucpath"] },
      );
      throw err;
    }
    const result = lookup.selection.selected;
    if (!result) {
      log.step(`No detail page for EID ${input.emplId}`);
      ctx.updateData({
        emplId: input.emplId,
        hrStatus: "Not found",
        ucpathFound: systemPresence(false),
      });
      await ctx.captureAndStampScreenshot(
        "no UCPath detail",
        "personOrgSearchScreenshot",
        { systems: ["ucpath"] },
      );
      return [];
    }
    log.success(
      `EID ${result.emplId} resolved → ${result.name} | ${result.department ?? "?"} | ${result.hrStatus}`,
    );
    ctx.updateData({
      resolvedName: toLastFirstName(result.name, result.lastName),
      emplId: result.emplId,
      department: result.department ?? "",
      hrStatus: result.hrStatus,
      jobTitle: result.jobCodeDescription ?? "",
      ucpathFound: systemPresence(true),
    });
    await ctx.captureAndStampScreenshot("person-org-summary", "personOrgScreenshot", {
      systems: ["ucpath"],
    });
    return lookup.results as EidResult[];
  }

  let lookup: Awaited<ReturnType<typeof lookupPersonInUcpath>>;
  try {
    lookup = await lookupPersonInUcpath(page, { kind: "by-name", name: input.name }, {
      keepNonHdh: input.keepNonHdh,
    });
  } catch (err) {
    log.error(`Search failed for "${input.name}": ${errorMessage(err)}`);
    ctx.updateData({ hrStatus: "Error" });
    await ctx.captureAndStampScreenshot(
      "UCPath search failed",
      "personOrgSearchScreenshot",
      { systems: ["ucpath"] },
    );
    throw err;
  }
  if (lookup.results.length === 0) {
    log.step(`No SDCMP results for "${input.name}"`);
    ctx.updateData({ hrStatus: "Not found", ucpathFound: systemPresence(false) });
    await ctx.captureAndStampScreenshot(
      "person-org-summary-search-results",
      "personOrgSearchScreenshot",
      { systems: ["ucpath"] },
    );
    return [];
  }
  const first = lookup.selection.selected ?? lookup.results[0];
  log.success(
    `Found ${lookup.results.length} result(s) for "${input.name}": EID ${first.emplId} | ${first.department ?? "?"} | ${first.jobCodeDescription}`,
  );
  ctx.updateData({
    resolvedName: toLastFirstName(first.name, first.lastName),
    emplId: first.emplId,
    department: first.department ?? "",
    hrStatus: first.hrStatus,
    jobTitle: first.jobCodeDescription ?? "",
    ucpathFound: systemPresence(true),
  });
  await ctx.captureAndStampScreenshot("person-org-summary", "personOrgScreenshot", {
    systems: ["ucpath"],
  });
  return lookup.results as EidResult[];
}

export function splitResolvedName(fullName: string): { lastName: string; firstName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { lastName: "", firstName: "" };
  if (parts.length === 1) return { lastName: parts[0], firstName: "" };
  return { lastName: parts[parts.length - 1], firstName: parts[0] };
}

export function resolveCrmSearchNameParts(
  resolved: string,
): { lastName: string; firstName: string } {
  const parsed = parseLastFirstName(resolved);
  if (parsed) return { lastName: parsed.lastName, firstName: parsed.firstName };
  return splitResolvedName(resolved);
}

export function matchCrmEid(
  sdcmp: EidResult[],
  crmRecords: CrmRecord[],
): { crmMatch: "direct" | "date" | "none"; crmMatchedEmplId?: string } {
  const directMatchedEids = new Set(
    crmRecords
      .map((crec) => crec.ucpathEmployeeId)
      .filter((eid): eid is string => Boolean(eid))
      .filter((eid) => sdcmp.some((r) => r.emplId === eid)),
  );
  if (directMatchedEids.size === 1) {
    return { crmMatch: "direct", crmMatchedEmplId: [...directMatchedEids][0] };
  }
  if (directMatchedEids.size > 1) {
    log.step(
      `CRM cross-verify: ${directMatchedEids.size} distinct direct EID matches — ambiguous, not resolving`,
    );
    return { crmMatch: "none" };
  }
  for (const crec of crmRecords) {
    const crmDate = crec.firstDayOfService;
    if (!crmDate) continue;
    for (const ucRec of sdcmp) {
      const ucDate = ucRec.startDate || ucRec.effectiveDate;
      if (!ucDate) continue;
      if (datesWithinDays(crmDate, ucDate, 7)) {
        return { crmMatch: "date", crmMatchedEmplId: ucRec.emplId };
      }
    }
  }
  return { crmMatch: "none" };
}

async function stampCrmStartDateAndScreenshot<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
  crmRecords: CrmRecord[],
  resolvedEid?: string,
): Promise<void> {
  const startDate = pickCrmStartDate(crmRecords, resolvedEid);
  const identityRecord =
    pickCrmRecord(crmRecords, resolvedEid) ??
    (crmRecords.length === 1 ? crmRecords[0] : undefined);
  const patch: Record<string, string> = {
    startDate,
    crmFound: systemPresence(crmRecords.length > 0),
  };
  if (identityRecord && !dataString(ctx.data.resolvedName).trim()) {
    patch.resolvedName = displayPersonName(identityRecord.name);
    if (identityRecord.department?.trim()) {
      patch.department = identityRecord.department.trim();
    }
    if (identityRecord.ucpathEmployeeId?.trim() && !dataString(ctx.data.emplId).trim()) {
      patch.emplId = identityRecord.ucpathEmployeeId.trim();
    }
  }
  ctx.updateData(patch);
  if (crmRecords.length === 0) {
    log.step("CRM start date: no CRM record — Start Date left blank");
    await ctx.captureAndStampScreenshot("no CRM record", "crmSearchScreenshot", {
      systems: ["crm"],
    });
    return;
  }
  log.step(`CRM start date: "${startDate || "(none)"}" (EID ${resolvedEid || "?"})`);
  await ctx.captureAndStampScreenshot("crm-record", "crmRecordScreenshot", {
    systems: ["crm"],
  });
}

async function crossVerificationStep<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
  input: PersonLookupItem,
  sdcmp: EidResult[],
): Promise<void> {
  const crmPage = await ctx.page("crm");

  if (isMatchInput(input)) {
    const matchedEmplId = dataString(ctx.data.matchedEmplId).trim();
    let crmRecords: CrmRecord[];
    try {
      crmRecords = await searchCrmByEidOrName(crmPage, {
        ...(matchedEmplId ? { emplId: matchedEmplId } : {}),
        lastName: input.lastName,
        firstName: input.firstName,
      });
    } catch (err) {
      log.error(
        `CRM match check failed for "${input.lastName}, ${input.firstName}" — ${errorMessage(err)}`,
      );
      await ctx.captureAndStampScreenshot("CRM search failed", "crmSearchScreenshot", {
        systems: ["crm"],
      });
      throw err;
    }
    await stampCrmStartDateAndScreenshot(ctx, crmRecords, matchedEmplId || undefined);
    return;
  }

  if (isEidInput(input)) {
    const { lastName, firstName } = resolveCrmSearchNameParts(
      dataString(ctx.data.resolvedName, ctx.data.searchName),
    );
    let crmRecords: CrmRecord[] = [];
    try {
      crmRecords = await searchCrmByEidOrName(crmPage, {
        emplId: input.emplId,
        lastName,
        firstName,
      });
    } catch (err) {
      log.error(`CRM start date: search failed for EID ${input.emplId} — ${errorMessage(err)}`);
      ctx.updateData({ crmFound: systemPresence(false) });
      await ctx.captureAndStampScreenshot("CRM search failed", "crmSearchScreenshot", {
        systems: ["crm"],
      });
    }
    await stampCrmStartDateAndScreenshot(ctx, crmRecords, input.emplId);
    return;
  }

  const searchName = dataString(ctx.data.searchName, input.name).trim();
  let parsed: ReturnType<typeof parseNameInput>;
  try {
    parsed = parseNameInput(searchName);
  } catch (err) {
    log.error(`CRM cross-verify: invalid name "${searchName}" — ${errorMessage(err)}`);
    ctx.updateData({ crmMatch: "", startDate: "", crmFound: systemPresence(false) });
    return;
  }

  let crmRecords: CrmRecord[];
  try {
    crmRecords = await searchCrmByName(crmPage, parsed.lastName, parsed.first);
  } catch (err) {
    log.error(`CRM cross-verify: search failed for "${searchName}" — ${errorMessage(err)}`);
    ctx.updateData({ crmMatch: "", startDate: "", crmFound: systemPresence(false) });
    await ctx.captureAndStampScreenshot("CRM search failed", "crmSearchScreenshot", {
      systems: ["crm"],
    });
    return;
  }

  if (crmRecords.length === 0) {
    log.step(`CRM: no records for "${searchName}"`);
    ctx.updateData({ crmMatch: "", startDate: "", crmFound: systemPresence(false) });
    await ctx.captureAndStampScreenshot("no CRM record", "crmSearchScreenshot", {
      systems: ["crm"],
    });
    return;
  }

  if (sdcmp.length === 0) {
    const withEid = crmRecords.filter((r) => r.ucpathEmployeeId);
    const distinctEids = new Set(withEid.map((r) => r.ucpathEmployeeId));
    if (distinctEids.size > 1) {
      log.step(
        `CRM-only: ${distinctEids.size} distinct EIDs found, no UCPath cross-check — ambiguous, not resolving`,
      );
      ctx.updateData({ crmMatch: "ambiguous", crmFound: systemPresence(true) });
      await stampCrmStartDateAndScreenshot(ctx, crmRecords);
      return;
    }
    if (withEid.length > 0) {
      const record = withEid[0];
      log.success(`CRM-only EID: ${record.ucpathEmployeeId} (UCPath had no SDCMP match)`);
      ctx.updateData({
        emplId: record.ucpathEmployeeId,
        department: record.department ?? "",
        resolvedName: displayPersonName(record.name),
        crmMatch: "crm-only",
        crmFound: systemPresence(true),
      });
      await stampCrmStartDateAndScreenshot(ctx, crmRecords, record.ucpathEmployeeId);
      return;
    }
    ctx.updateData({ crmMatch: "none" });
    await stampCrmStartDateAndScreenshot(ctx, crmRecords);
    return;
  }

  const { crmMatch, crmMatchedEmplId } = matchCrmEid(sdcmp, crmRecords);
  if (crmMatch === "direct") {
    log.success(`Direct EID match: ${crmMatchedEmplId}`);
  } else if (crmMatch === "date") {
    log.success(`Date match → EID ${crmMatchedEmplId}`);
  }
  ctx.updateData({ crmMatch, ...(crmMatchedEmplId ? { crmMatchedEmplId } : {}) });
  await stampCrmStartDateAndScreenshot(
    ctx,
    crmRecords,
    crmMatchedEmplId ?? dataString(ctx.data.emplId),
  );
}

function stampActiveCheckFields<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
  outcome: ActiveCheckOutcome,
): void {
  const isAmbiguous = outcome.activeStatus === "ambiguous";
  const isCrmOnly = outcome.activeStatus === "n/a";
  ctx.updateData({
    activeStatus: outcome.activeStatus,
    hrStatus: outcome.hrStatus,
    department: outcome.department,
    ...(isAmbiguous
      ? { emplId: "", resolvedName: "", jobTitle: "" }
      : {
          ...(outcome.emplId ? { emplId: outcome.emplId } : {}),
          ...(outcome.name ? { resolvedName: outcome.name } : {}),
        }),
    ucpathStartDate: outcome.startDate,
    effdt: outcome.effdt,
    terminationDate: outcome.terminationDate,
    terminationReason: outcome.terminationReason,
    expectedJobEndDate: outcome.expectedJobEndDate,
    isActive: String(outcome.isActive),
    isHdhAccepted: String(outcome.isHdhAccepted),
    candidateEids: outcome.candidateEids.join(", "),
    ...(isCrmOnly ? { ucpathFound: systemPresence(false), crmFound: systemPresence(true) } : {}),
  });
  if (outcome.activeStatus === "active") {
    log.success(`Person Lookup active status: ${outcome.emplId} is active (HDH)`);
  } else {
    log.step(`Person Lookup active status: ${outcome.searchName} → ${outcome.activeStatus}`);
  }
}

export function resolveActiveStatusResultsForPersonLookup(args: {
  input: PersonLookupSearchInput;
  sdcmpFromSearch: EidResult[];
  crmMatchedEmplId?: string;
}): {
  deriveInput: { kind: "by-eid"; emplId: string } | { kind: "by-name"; name: string };
  results: EidResult[];
} {
  return resolvePersonLookupForEidLookup({
    input: isEidInput(args.input)
      ? { kind: "by-eid", emplId: args.input.emplId }
      : { kind: "by-name", name: args.input.name },
    sdcmpFromSearch: args.sdcmpFromSearch,
    crmMatchedEmplId: args.crmMatchedEmplId,
  }) as {
    deriveInput: { kind: "by-eid"; emplId: string } | { kind: "by-name"; name: string };
    results: EidResult[];
  };
}

async function activeStatusStep<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
  input: PersonLookupSearchInput,
  sdcmpFromSearch: EidResult[],
): Promise<void> {
  const crmMatch = ctx.data.crmMatch as string | undefined;
  const crmFound = dataString(ctx.data.crmFound) === "Found";

  if (!isEidInput(input) && crmMatch === "crm-only") {
    const page = await ctx.page("ucpath");
    const eid = dataString(ctx.data.emplId).trim();
    if (!/^10\d{6}$/.test(eid)) {
      stampActiveCheckFields(
        ctx,
        crmFound
          ? deriveCrmOnlyCheckOutcome(
              { kind: "by-eid", emplId: eid },
              {
                name: dataString(ctx.data.resolvedName),
                department: dataString(ctx.data.department),
                emplId: eid,
              },
            )
          : deriveActiveCheckOutcome({ kind: "by-eid", emplId: eid }, []),
      );
      return;
    }
    const lookup = await lookupPersonInUcpath(page, { kind: "by-eid", emplId: eid });
    const results = lookup.results;
    await ctx.captureAndStampScreenshot("person-org-summary", "personOrgScreenshot", {
      systems: ["ucpath"],
    });
    if (results.length > 0) {
      ctx.updateData({ ucpathFound: systemPresence(true) });
      stampActiveCheckFields(ctx, deriveActiveCheckOutcome({ kind: "by-eid", emplId: eid }, results));
      return;
    }
    stampActiveCheckFields(
      ctx,
      deriveCrmOnlyCheckOutcome(
        { kind: "by-eid", emplId: eid },
        {
          name: dataString(ctx.data.resolvedName),
          department: dataString(ctx.data.department),
          emplId: eid,
        },
      ),
    );
    return;
  }

  const { deriveInput, results } = resolveActiveStatusResultsForPersonLookup({
    input: !isEidInput(input) && typeof ctx.data.searchName === "string"
      ? { ...input, name: ctx.data.searchName }
      : input,
    sdcmpFromSearch,
    crmMatchedEmplId:
      typeof ctx.data.crmMatchedEmplId === "string" ? ctx.data.crmMatchedEmplId : undefined,
  });
  const outcome = deriveActiveCheckOutcome(deriveInput, results);
  if (outcome.activeStatus === "not-found" && crmFound) {
    stampActiveCheckFields(
      ctx,
      deriveCrmOnlyCheckOutcome(deriveInput, {
        name: dataString(ctx.data.resolvedName),
        department: dataString(ctx.data.department),
        emplId: dataString(ctx.data.emplId) || (deriveInput.kind === "by-eid" ? deriveInput.emplId : ""),
      }),
    );
    return;
  }
  stampActiveCheckFields(ctx, outcome);
}

async function crmDatesStep<TSteps extends readonly string[]>(
  ctx: Ctx<TSteps, PersonLookupItem>,
): Promise<void> {
  const name = dataString(ctx.data.resolvedName, ctx.data.searchName).trim();
  if (!name) {
    log.step("CRM dates: no resolved name available — skipping");
    return;
  }

  let parsed: ReturnType<typeof parseNameInput>;
  try {
    parsed = parseNameInput(name);
  } catch (err) {
    log.step(`CRM dates: could not parse name "${name}" — ${errorMessage(err)} — skipping`);
    return;
  }

  const crmPage = await ctx.page("crm");

  let crmRecords: Awaited<ReturnType<typeof searchCrmByName>>;
  try {
    crmRecords = await searchCrmByName(crmPage, parsed.lastName, parsed.first);
  } catch (err) {
    log.error(`CRM dates: search failed for "${name}" — ${errorMessage(err)}`);
    return;
  }

  if (crmRecords.length === 0) {
    log.step(`CRM dates: no record found for "${name}"`);
    return;
  }

  const resolvedEid = dataString(ctx.data.emplId).trim();
  const primary = resolvedEid
    ? crmRecords.find((r) => r.ucpathEmployeeId === resolvedEid)
    : (crmRecords.length === 1 ? crmRecords[0] : undefined);

  if (!primary) {
    log.step(
      `CRM dates: no confident CRM record match for "${name}"${resolvedEid ? ` (EID ${resolvedEid})` : ""} — skipping`,
    );
    return;
  }

  ctx.updateData({
    employmentDate: primary.firstDayOfService ?? "",
    oathDate: primary.dateSigned ?? "",
  });
  log.success(
    `CRM dates: employment="${primary.firstDayOfService ?? ""}" oath="${primary.dateSigned ?? ""}"`,
  );
}

export const personLookupWorkflow = defineWorkflow<PersonLookupItem, typeof steps>({
  name: "person-lookup",
  label: "Person Lookup",
  archetype: "single",
  inputSubject: (input) => (isEidInput(input) ? "eid" : "name"),
  statusExtensions: personLookupStatusExtensions,
  code: "pl",
  category: "Search",
  iconName: "Search",
  systems: [
    {
      id: "ucpath",
      login: requireLogin(loginToUCPath, "UCPath authentication failed"),
    },
    {
      id: "crm",
      login: requireLogin(loginToACTCrm, "CRM authentication failed"),
    },
  ],
  authSteps: true,
  steps,
  schema: PersonLookupItemSchema,
  runtimePolicy: PERSON_LOOKUP_WORKFLOW_RUNTIME_POLICY,
  queueTitle: { kind: "single" },
  batch: { mode: "shared-context-pool", poolSize: 4, preEmitPending: true },
  detailFields: [
    { key: "searchName", label: "Search" },
    { key: "resolvedName", label: "Name" },
    { key: "emplId", label: "EID" },
    { key: "department", label: "Dept" },
    { key: "hrStatus", label: "HR Status" },
    { key: "ucpathFound", label: "UCPath" },
    { key: "crmFound", label: "CRM" },
    { key: "startDate", label: "Start Date" },
    { key: "terminationDate", label: "End Date", conditional: true },
    { key: "terminationReason", label: "Term Reason", conditional: true },
    { key: "found", label: "Found in UCPath", conditional: true },
    { key: "matchedEmplId", label: "Matched Empl ID", conditional: true },
    { key: "matchedName", label: "Matched Name", conditional: true },
  ],
  getName: (d) => d.searchName ?? "",
  getId: (d) => d.searchName ?? "",
  operatorSubject: (input) =>
    isMatchInput(input)
      ? buildOperatorSubject({
          kind: "person",
          value: `${input.lastName}, ${input.firstName}`,
        })
      : isEidInput(input)
      ? buildOperatorSubject({ kind: "eid", value: input.emplId })
      : buildOperatorSubject({ kind: "person", value: input.name }),
  initialData: (input) =>
    isMatchInput(input)
      ? { searchName: displayPersonLookupInput(input) }
      : isEidInput(input)
      ? { searchName: displayPersonLookupInput(input), emplId: input.emplId }
      : { searchName: normalizeName(input.name) },
  deriveItemId: derivePersonLookupItemId,
  handler: handlePersonLookup,
});

export async function handlePersonLookup(
  ctx: Ctx<typeof steps, PersonLookupItem>,
  input: PersonLookupItem,
  matchSearchImpl: typeof searchPerson = searchPerson,
): Promise<void> {
  const mode = resolvePersonLookupMode(input);
  const crmCheck = resolvePersonLookupCrmCheck(input);

  if (mode === "match") {
    if (!isMatchInput(input)) {
      throw new Error(
        `Person Lookup mode "match" requires lastName, firstName, and an SSN or DOB`,
      );
    }
    ctx.updateData({ searchName: displayPersonLookupInput(input) });
    await ctx.step("searching", async () => handlePersonMatch(ctx, input, matchSearchImpl));
    if (crmCheck) {
      await ctx.step("cross-verification", async () => {
        await crossVerificationStep(ctx, input, []);
      });
    } else {
      ctx.skipStep("cross-verification");
    }
    ctx.skipStep("active-status");
    ctx.skipStep("crm-dates");
    return;
  }

  if (isMatchInput(input)) {
    throw new Error(
      `Person Lookup Search mode requires a name or Empl ID; match-shaped input must set mode="match"`,
    );
  }

  ctx.updateData({
    searchName: isEidInput(input)
      ? displayPersonLookupInput(input)
      : normalizeName(input.name),
  });
  const sdcmp = await ctx.step("searching", async () => searchingStep(ctx, input));
  if (crmCheck) {
    await ctx.step("cross-verification", async () => {
      await crossVerificationStep(ctx, input, sdcmp);
    });
  } else {
    ctx.skipStep("cross-verification");
  }
  await ctx.step("active-status", async () => activeStatusStep(ctx, input, sdcmp));
  if (!crmCheck || input.includeCrmDates !== true) {
    ctx.skipStep("crm-dates");
  } else {
    await ctx.step("crm-dates", async () => crmDatesStep(ctx));
  }
}

export async function runPersonLookup(input: PersonLookupItem): Promise<void> {
  await runWorkflow(personLookupWorkflow, input);
}

export { dedupeNames, prepareNames } from "./name-batch.js";

export const runPersonLookupCli = buildCliAdapter<[string[]], PersonLookupItem>({
  workflow: personLookupWorkflow,
  emptyMessage: "runPersonLookupCli: no names or EIDs provided",
  buildInputs: (names) => prepareNames(names).map((name) => ({ name })),
  deriveItemId: derivePersonLookupItemId,
  buildPendingData: (item, itemId) => {
    const n = "name" in item && item.name ? normalizeName(item.name) : ("emplId" in item ? item.emplId : "");
    const subject = personLookupWorkflow.config.operatorSubject?.(item);
    const parentSubject = "parentSubject" in item ? item.parentSubject : undefined;
    return {
      searchName: n,
      __name: n ?? "",
      __id: n ?? itemId,
      ...(parentSubject ? rootQueueTitleData(parentSubject) : {}),
      ...operatorSubjectData(subject),
    };
  },
});
