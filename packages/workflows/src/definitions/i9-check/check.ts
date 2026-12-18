import { log } from "@hr-automation/tracker/log";
import { getTimekeeperName, PATHS } from "@hr-automation/services/config";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { searchPerson } from "@hr-automation/systems/ucpath/navigate";
import { lookupPersonInUcpath } from "../../shared/person-lookup/lookup.js";
import {
  crossRefFromRow,
  loadEmployeeActionHistory,
  lookupActionHistoryRowByEmplId,
  lookupActionHistoryRowByPpsId,
  type ActionHistoryIndex,
  type ActionHistoryRow,
} from "@hr-automation/services/matching/employee-action-history";
import {
  appendI9CheckTrackerRow,
  decideI9RetentionAction,
  type I9CheckTrackerRow,
} from "@hr-automation/services/workbooks/i9-check-tracker";
import type { I9CheckMemberInput } from "./schema.js";
import {
  selectPersonLookupByHireDate,
  type HireDateLookupOutcome,
} from "./select-by-hire-date.js";

export interface I9CheckSearchOutcome {
  status: "found" | "not-found" | "ambiguous";
  emplId: string;
  matchedName: string;
  candidateCount: number;
  ambiguousReason?: "multiple-candidates" | "missing-hire-date" | "multiple-hire-date-matches";
}

type I9CheckSteps = readonly ["person-match", "person-lookup", "roster-match"];

type I9CheckCtx = Pick<
  Ctx<I9CheckSteps, Record<string, unknown>>,
  "page" | "step" | "updateData" | "screenshot" | "skipStep"
>;

export interface I9CheckDeps {
  searchImpl?: typeof searchPerson;
  lookupImpl?: typeof lookupPersonInUcpath;
  loadRosterImpl?: () => Promise<ActionHistoryIndex>;
  appendRowImpl?: typeof appendI9CheckTrackerRow;
  trackerPath?: string;
  reviewerName?: string;
  today?: Date;
}

export async function runI9CheckMember(
  ctx: I9CheckCtx,
  input: I9CheckMemberInput,
  deps: I9CheckDeps = {},
): Promise<void> {
  const { person } = input;

  ctx.updateData({
    name: person.name,
    i9Check: "true",
    i9HireDate: person.hireDate ?? "",
    eid: "",
    ppsEid: input.roster?.ppsEid ?? "",
    separationDate: input.roster?.separationDate ?? "",
    section1Present: person.sourcePage ? `Yes — page ${person.sourcePage}` : "Missing",
    section2Present: person.section2Page ? `Yes — page ${person.section2Page}` : "Missing",
  });

  const reviewerName = deps.reviewerName ?? getTimekeeperName();

  let outcome: I9CheckSearchOutcome = {
    status: "not-found",
    emplId: "",
    matchedName: "",
    candidateCount: 0,
  };

  await ctx.step("person-match", async () => {
    const page = await ctx.page("ucpath");
    outcome = await runPersonMatch(page, input, deps);
    ctx.updateData({
      personMatchFound: outcome.status === "found" ? "true" : "false",
      ...(outcome.emplId ? { personMatchEmplId: outcome.emplId } : {}),
    });
    log.step(
      `[i9-check] person-match for "${person.name}" (record ${input.recordIndex}): ` +
      `${outcome.status}${outcome.emplId ? ` EID ${outcome.emplId}` : ""}` +
      `${outcome.status === "ambiguous" ? ` (${outcome.candidateCount} candidates)` : ""}`,
    );
    await ctx.screenshot({
      kind: "form",
      label: "i9-check-person-match",
      systems: ["ucpath"],
    });
  });

  if (outcome.status === "found" && outcome.emplId) {
    ctx.skipStep("person-lookup");
  } else {
    await ctx.step("person-lookup", async () => {
      const page = await ctx.page("ucpath");
      outcome = await runPersonLookup(page, input, deps);
      ctx.updateData({
        personLookupStatus: outcome.status,
        ...(outcome.emplId ? { personLookupEmplId: outcome.emplId } : {}),
      });
      log.step(
        `[i9-check] person-lookup for "${person.name}" (record ${input.recordIndex}): ` +
        `${outcome.status}${outcome.emplId ? ` EID ${outcome.emplId}` : ""}` +
        `${outcome.ambiguousReason ? ` (${outcome.ambiguousReason})` : ""}` +
        `${outcome.status === "ambiguous" ? ` · ${outcome.candidateCount} candidates` : ""}`,
      );
      await ctx.screenshot({
        kind: "form",
        label: "i9-check-person-lookup",
        systems: ["ucpath"],
      });
    });
  }

  await ctx.step("roster-match", async () => {
    const found = outcome.status === "found";
    const seed = input.roster;
    let rosterRow: ActionHistoryRow | undefined;
    let rematchHow: "empl-id" | "pps" | undefined;
    if (found && outcome.emplId) {
      const loadRoster = deps.loadRosterImpl ?? (() => loadEmployeeActionHistory());
      const index = await loadRoster();
      rosterRow = lookupActionHistoryRowByEmplId(outcome.emplId, index);
      if (rosterRow) {
        rematchHow = "empl-id";
      } else {
        const ppsSeed = seed?.ppsEid ?? seed?.ppsEidPadded;
        if (ppsSeed) {
          rosterRow = lookupActionHistoryRowByPpsId(ppsSeed, index);
          if (rosterRow) rematchHow = "pps";
        }
      }
      if (rosterRow) {
        const xref = crossRefFromRow(rosterRow);
        log.step(
          rematchHow === "pps"
            ? `[i9-check] Roster re-match by OCR PPS ${seed?.ppsEid ?? seed?.ppsEidPadded} ` +
              `(EID ${outcome.emplId} not on roster): PPS ${xref.ppsEid ?? "—"}, ` +
              `separation ${xref.i9SeparationDate ?? "—"}`
            : `[i9-check] Roster re-match by EID ${outcome.emplId}: PPS ${xref.ppsEid ?? "—"}, ` +
              `separation ${xref.i9SeparationDate ?? "—"}`,
        );
      } else {
        log.warn(
          `[i9-check] EID ${outcome.emplId} ("${person.name}") is not on the Action History roster — ` +
          `no separation date available` +
          (seed?.ppsEid ? ` (OCR PPS seed ${seed.ppsEid} also missed)` : ""),
        );
      }
    }

    const rosterXref = rosterRow ? crossRefFromRow(rosterRow) : undefined;
    const ppsDisplay = rosterXref?.ppsEid ?? seed?.ppsEid ?? "";
    const sepDisplay = rosterXref?.i9SeparationDate ?? seed?.separationDate ?? "";

    const decision = decideI9RetentionAction({
      found,
      ambiguous: outcome.status === "ambiguous",
      ambiguousCandidateCount: outcome.candidateCount,
      separationDate: rosterXref?.i9SeparationDate ?? seed?.separationDate,
      hasRosterRow: !!rosterRow || Boolean(seed?.separationDate),
      emplId: outcome.emplId || undefined,
      today: deps.today ?? new Date(),
    });

    let note = decision.note;
    if (outcome.status === "ambiguous" && outcome.ambiguousReason === "missing-hire-date") {
      note =
        "Person Org name match cannot be corroborated — I-9 hire date missing; review manually.";
    } else if (
      outcome.status === "ambiguous" &&
      outcome.ambiguousReason === "multiple-hire-date-matches"
    ) {
      note =
        "Multiple Person Org candidates match the I-9 hire date (±7 days) — review manually.";
    }

    ctx.updateData({
      ...(outcome.status !== "ambiguous"
        ? { ucpathFound: found ? "true" : "false" }
        : {}),
      ucpathFoundLabel: decision.foundLabel,
      eid: outcome.emplId || "",
      ...(outcome.matchedName ? { matchedName: outcome.matchedName } : {}),
      ppsEid: ppsDisplay,
      separationDate: sepDisplay,
      i9RetentionAction: decision.action,
      ...(note ? { i9RetentionNote: note } : {}),
    });

    const row: I9CheckTrackerRow = {
      employeeName: person.name,
      ppsEid:
        rosterXref?.ppsEidPadded
        ?? rosterXref?.ppsEid
        ?? seed?.ppsEidPadded
        ?? seed?.ppsEid
        ?? "",
      ucpathEmplId: found ? outcome.emplId : "",
      hireDate: person.hireDate ?? "",
      separationDate: rosterXref?.i9SeparationDate ?? seed?.separationDate ?? "",
      foundInUcpath: decision.foundLabel,
      action: decision.action,
      reviewerName,
      notes: note,
    };
    const trackerPath = deps.trackerPath ?? PATHS.i9CheckTrackerPath;
    const appendRow = deps.appendRowImpl ?? appendI9CheckTrackerRow;
    await appendRow(trackerPath, row);
    log.success(
      `[i9-check] "${person.name}" → ${decision.foundLabel}` +
      `${decision.action ? ` · ${decision.action}` : ""} — appended to ${trackerPath}`,
    );
  });
}

async function runPersonMatch(
  page: Awaited<ReturnType<I9CheckCtx["page"]>>,
  input: I9CheckMemberInput,
  deps: I9CheckDeps,
): Promise<I9CheckSearchOutcome> {
  const { person } = input;
  const hasIdentifier = Boolean(person.ssn || person.dob);

  if (!hasIdentifier || !person.firstName || !person.lastName) {
    const missing = [
      !hasIdentifier ? "SSN/DOB" : null,
      !person.firstName ? "firstName" : null,
      !person.lastName ? "lastName" : null,
    ].filter(Boolean);
    log.step(
      `[i9-check] person-match skipped for "${person.name}" — missing ${missing.join(", ")}; ` +
      `treating as not-found so person-lookup can run`,
    );
    return { status: "not-found", emplId: "", matchedName: "", candidateCount: 0 };
  }

  const search = deps.searchImpl ?? searchPerson;
  const result = await search(
    page,
    person.ssn ?? "",
    person.firstName,
    person.lastName,
    person.dob ?? "",
  );
  const match = result.matches?.[0];
  return {
    status: result.found ? "found" : "not-found",
    emplId: match?.emplId ?? "",
    matchedName: match
      ? [match.firstName, match.lastName].filter(Boolean).join(" ")
      : "",
    candidateCount: result.matches?.length ?? 0,
  };
}

async function runPersonLookup(
  page: Awaited<ReturnType<I9CheckCtx["page"]>>,
  input: I9CheckMemberInput,
  deps: I9CheckDeps,
): Promise<I9CheckSearchOutcome> {
  const { person } = input;
  const lookup = deps.lookupImpl ?? lookupPersonInUcpath;
  const result = await lookup(
    page,
    { kind: "by-name", name: person.name },
    { keepNonHdh: true },
  );

  const hireOutcome: HireDateLookupOutcome = selectPersonLookupByHireDate(
    person.hireDate,
    result.results,
  );

  if (hireOutcome.status === "found") {
    return {
      status: "found",
      emplId: hireOutcome.emplId,
      matchedName: hireOutcome.matchedName,
      candidateCount: 1,
    };
  }
  if (hireOutcome.status === "not-found") {
    return {
      status: "not-found",
      emplId: "",
      matchedName: "",
      candidateCount: hireOutcome.candidateCount,
    };
  }
  return {
    status: "ambiguous",
    emplId: "",
    matchedName: "",
    candidateCount: hireOutcome.candidateCount,
    ambiguousReason: hireOutcome.reason,
  };
}
