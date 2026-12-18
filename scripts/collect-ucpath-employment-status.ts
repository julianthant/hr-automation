import { readFileSync, writeFileSync } from "fs";
import { UCPATH_SMART_HR_URL } from "@hr-automation/services/config";
import { launchBrowser } from "@hr-automation/browser/launch";
import { loginToUCPath } from "@hr-automation/systems/auth/login";
import { lookupPersonInUcpath } from "@hr-automation/workflows/person-lookup/lookup";
import type { PersonLookupResult } from "@hr-automation/workflows/person-lookup/outcome";
import { searchPerson } from "@hr-automation/systems/ucpath/navigate";
import {
  selectPersonLookupByHireDate,
  type HireDateLookupOutcome,
} from "@hr-automation/workflows/i9-check/select-by-hire-date";

interface PersonInput {
  key: string;
  name: string;
  firstName: string;
  lastName: string;
  dob?: string;
  firstDay?: string;
}

interface InstanceRow {
  emplId: string;
  hrStatus: string;
  department: string;
  startDate: string;
  effectiveDate: string;
  terminationDate: string;
  terminationReason: string;
}

interface PersonFinding {
  key: string;
  name: string;
  attempts: number;
  identityFactors: string[];
  resolvedEmplId: string;
  searchMatchEmplIds: string[];
  nameLookupCandidateEids: string[];
  hireDateGate: HireDateLookupOutcome | null;
  conflict: string;
  searchMatchError: string;
  rows: InstanceRow[];
  anyActive: boolean | null;
  latestTerminationDate: string;
  fiveYearsElapsed: boolean | null;
  status: "active" | "terminated" | "not-found" | "ambiguous" | "unresolved-dates" | "error";
  error: string;
}

const US_DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;

function parseUsDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!US_DATE.test(trimmed)) return null;
  const [m, d, y] = trimmed.split("/").map(Number);
  const date = new Date(y, m - 1, d);
  return date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

function rowIsInactive(row: InstanceRow): boolean {
  const term = row.terminationDate.trim();
  const hasTermDate = term.length > 0 && term !== "Active";
  return hasTermDate || /inactive|terminated|separated/i.test(row.hrStatus);
}

function toInstanceRow(r: PersonLookupResult): InstanceRow {
  return {
    emplId: r.emplId,
    hrStatus: r.hrStatus ?? "",
    department: r.department ?? "",
    startDate: r.startDate ?? "",
    effectiveDate: r.effectiveDate ?? "",
    terminationDate: r.terminationDate && r.terminationDate !== "Active" ? r.terminationDate : "",
    terminationReason: r.terminationReason ?? "",
  };
}

function fiveYearsElapsedSince(termination: Date, today: Date): boolean {
  const boundary = new Date(termination);
  boundary.setFullYear(boundary.getFullYear() + 5);
  return boundary.getTime() <= today.getTime();
}

async function checkPerson(
  page: import("playwright").Page,
  person: PersonInput,
): Promise<Omit<PersonFinding, "attempts">> {
  let searchMatchEmplIds: string[] = [];
  let searchMatchError = "";
  if (person.dob && person.firstName && person.lastName) {
    try {
      const match = await searchPerson(page, "", person.firstName, person.lastName, person.dob);
      const surname = person.lastName.trim().toLowerCase();
      searchMatchEmplIds = (match.matches ?? [])
        .filter((m) => (m.lastName ?? "").trim().toLowerCase() === surname)
        .map((m) => m.emplId)
        .filter(Boolean);
    } catch (err) {
      searchMatchError = String(err);
    }
  }
  const dobEid = searchMatchEmplIds.length === 1 ? searchMatchEmplIds[0] : "";

  const lookup = await lookupPersonInUcpath(
    page,
    { kind: "by-name", name: person.name },
    { keepNonHdh: true },
  );
  const nameRows = lookup.results.map(toInstanceRow);
  const candidateEids = Array.from(new Set(nameRows.map((r) => r.emplId).filter(Boolean)));

  const hireDateGate: HireDateLookupOutcome | null = person.firstDay
    ? selectPersonLookupByHireDate(
        person.firstDay,
        lookup.results.map((r) => ({
          emplId: r.emplId,
          name: r.name,
          startDate: r.startDate,
          effectiveDate: r.effectiveDate,
        })),
      )
    : null;
  const hireEid = hireDateGate?.status === "found" ? hireDateGate.emplId : "";

  const conflict =
    dobEid && hireEid && dobEid !== hireEid
      ? `Search/Match (name+DOB) resolved ${dobEid} but hire-date gate resolved ${hireEid}`
      : "";

  let resolvedEmplId = "";
  const identityFactors: string[] = [];
  if (dobEid && hireEid && dobEid === hireEid) {
    resolvedEmplId = dobEid;
    identityFactors.push("name", "dob", "hire-date");
  } else if (dobEid && !conflict) {
    resolvedEmplId = dobEid;
    identityFactors.push("name", "dob");
  } else if (hireEid && !conflict) {
    resolvedEmplId = hireEid;
    identityFactors.push("name", "hire-date");
  } else if (!conflict && candidateEids.length === 1) {
    resolvedEmplId = candidateEids[0];
    identityFactors.push("name");
  }

  const base = {
    key: person.key,
    name: person.name,
    identityFactors,
    resolvedEmplId,
    searchMatchEmplIds,
    nameLookupCandidateEids: candidateEids,
    hireDateGate,
    conflict,
    searchMatchError,
    error: "",
  };

  if (conflict) {
    return {
      ...base,
      rows: nameRows,
      anyActive: null,
      latestTerminationDate: "",
      fiveYearsElapsed: null,
      status: "ambiguous",
    };
  }

  if (!resolvedEmplId) {
    const status =
      candidateEids.length > 1 || hireDateGate?.status === "ambiguous" ? "ambiguous" : "not-found";
    return {
      ...base,
      rows: nameRows,
      anyActive: null,
      latestTerminationDate: "",
      fiveYearsElapsed: null,
      status,
    };
  }

  let rows = nameRows.filter((r) => r.emplId === resolvedEmplId);
  if (rows.length === 0) {
    const byEid = await lookupPersonInUcpath(page, { kind: "by-eid", emplId: resolvedEmplId }, {
      keepNonHdh: true,
    });
    rows = byEid.results.map(toInstanceRow);
  }
  if (rows.length === 0) {
    throw new Error(
      `Empl ID ${resolvedEmplId} resolved for "${person.name}" but Person Org Summary returned no rows for it`,
    );
  }

  const anyActive = rows.some((r) => !rowIsInactive(r));
  if (anyActive) {
    return {
      ...base,
      rows,
      anyActive: true,
      latestTerminationDate: "",
      fiveYearsElapsed: false,
      status: "active",
    };
  }

  const termDates = rows
    .map((r) => ({ raw: r.terminationDate, parsed: parseUsDate(r.terminationDate) }))
    .filter((d) => d.parsed !== null) as Array<{ raw: string; parsed: Date }>;
  if (termDates.length === 0) {
    return {
      ...base,
      rows,
      anyActive: false,
      latestTerminationDate: "",
      fiveYearsElapsed: null,
      status: "unresolved-dates",
    };
  }

  termDates.sort((a, b) => b.parsed.getTime() - a.parsed.getTime());
  const latest = termDates[0];
  return {
    ...base,
    rows,
    anyActive: false,
    latestTerminationDate: latest.raw,
    fiveYearsElapsed: fiveYearsElapsedSince(latest.parsed, new Date()),
    status: "terminated",
  };
}

async function main() {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath) {
    throw new Error(
      "Usage: collect-ucpath-employment-status.ts <input.json> <output.json>",
    );
  }
  const people: PersonInput[] = JSON.parse(readFileSync(inputPath, "utf8"));
  for (const p of people) {
    if (!p.key || !p.name || !p.firstName || !p.lastName) {
      throw new Error(`Input person missing key/name/firstName/lastName: ${JSON.stringify(p)}`);
    }
  }

  const { browser, page } = await launchBrowser({ headless: true });
  const findings: PersonFinding[] = [];
  try {
    let ok = false;
    for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
      try {
        if (attempt > 1) {
          await page.context().clearCookies();
          await page.goto("about:blank");
        }
        ok = await loginToUCPath(page);
        if (ok) {
          await page.goto(UCPATH_SMART_HR_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          if (/disco\.php|SSOService|Shibboleth|\bsso\b/i.test(page.url())) {
            console.log(
              `[shred-audit] login attempt ${attempt}: session bounced to SSO discovery — not authenticated`,
            );
            ok = false;
          }
        }
      } catch (err) {
        if (attempt === 4) throw err;
        console.log(`[shred-audit] UCPath login attempt ${attempt} threw: ${String(err).split("\n")[0]}`);
      }
      if (!ok) console.log(`[shred-audit] UCPath login attempt ${attempt} failed`);
    }
    if (!ok) throw new Error("UCPath authentication failed after 4 attempts");

    const workerCount = Math.max(1, Math.min(4, Number(process.env.SHRED_AUDIT_WORKERS ?? "3")));
    const context = page.context();
    const workerPages = [page];
    for (let i = 1; i < workerCount && i < people.length; i++) {
      workerPages.push(await context.newPage());
    }

    const slots: (PersonFinding | null)[] = people.map(() => null);
    let nextIndex = 0;
    const save = () =>
      writeFileSync(
        outputPath,
        JSON.stringify(
          { generatedAt: new Date().toISOString(), findings: slots.filter(Boolean) },
          null,
          2,
        ),
      );

    const worker = async (wpage: typeof page) => {
      for (;;) {
        const i = nextIndex++;
        if (i >= people.length) return;
        const person = people[i];
        let finding: PersonFinding | null = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const result = await checkPerson(wpage, person);
            finding = { ...result, attempts: attempt };
            if (result.status !== "not-found" && !result.searchMatchError) break;
          } catch (err) {
            if (finding) {
              finding = { ...finding, attempts: attempt, error: `retry attempt ${attempt} threw: ${String(err)}` };
              break;
            }
            finding = {
              key: person.key,
              name: person.name,
              attempts: attempt,
              identityFactors: [],
              resolvedEmplId: "",
              searchMatchEmplIds: [],
              nameLookupCandidateEids: [],
              hireDateGate: null,
              conflict: "",
              searchMatchError: "",
              rows: [],
              anyActive: null,
              latestTerminationDate: "",
              fiveYearsElapsed: null,
              status: "error",
              error: String(err),
            };
          }
        }
        if (!finding) throw new Error(`No finding produced for "${person.name}"`);
        slots[i] = finding;
        console.log(
          `[shred-audit] ${person.key} "${person.name}" → ${finding.status}` +
            (finding.resolvedEmplId ? ` (EID ${finding.resolvedEmplId})` : "") +
            (finding.latestTerminationDate ? ` term ${finding.latestTerminationDate}` : "") +
            (finding.fiveYearsElapsed !== null ? ` 5y=${finding.fiveYearsElapsed}` : ""),
        );
        save();
      }
    };

    await Promise.all(workerPages.map((p) => worker(p)));
    findings.push(...(slots.filter(Boolean) as PersonFinding[]));
  } finally {
    await browser?.close();
  }

  console.log(`[shred-audit] wrote ${findings.length} findings → ${outputPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
