import type { Page, Locator } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import { selectWorkforceJobForKuali } from "@hr-automation/domain/separation-job";
import { log } from "@hr-automation/tracker/log";
import { errorMessage, classifyPlaywrightError } from "@hr-automation/domain/errors";
import { jobSummary } from "./selectors.js";
import { waitForPeopleSoftProcessing } from "./navigate.js";
import { dismissPeopleSoftModalMask } from "../common/modal.js";
import { safeClick, safeFill } from "../common/index.js";

const JOB_SUMMARY_URL =
  "https://ucphrprdpub.universityofcalifornia.edu/psc/ucphrprd/EMPLOYEE/HRMS/c/ADMINISTER_WORKFORCE_(GBL).WF_JOB_SUMMARY.GBL";

export interface JobSummaryData {
  deptId: string;
  departmentDescription: string;
  jobCode: string;
  jobDescription: string;
  emplRecord?: string;
  positionNumber?: string;
}

export interface JobSummaryIdentity {
  found: boolean;
  name: string;
  data: JobSummaryData | null;
}

async function getFormRoot(page: Page): Promise<Locator> {
  const iframe = jobSummary.mainTargetIframeProbe(page);
  if ((await iframe.count()) > 0) {
    log.step("[Job Summary] Content is inside iframe");
    return page.frameLocator("#main_target_win0").locator("body");
  }
  return page.locator("body");
}

export function canSkipJobSummaryNavigation(state: {
  urlOnComponent: boolean;
  searchBoxPresent: boolean;
}): boolean {
  return state.urlOnComponent && state.searchBoxPresent;
}

export async function navigateToWorkforceJobSummary(page: Page): Promise<void> {
  const urlOnComponent = page.url().includes("WF_JOB_SUMMARY");
  if (urlOnComponent) {
    const root = await getFormRoot(page);
    const searchBoxPresent =
      (await jobSummary.emplIdInput(root).count().catch(() => 0)) > 0;
    if (canSkipJobSummaryNavigation({ urlOnComponent, searchBoxPresent })) {
      log.step("[Job Summary] Already on Workforce Job Summary search page");
      return;
    }
    log.step(
      "[Job Summary] On WF_JOB_SUMMARY but the Empl ID search box is absent "
      + "(detail view left by a prior document) — re-navigating to reset search state",
    );
  }

  log.step("[Job Summary] Navigating via direct URL...");
  await page.goto(JOB_SUMMARY_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

  if (page.url().includes("ucpathdiscovery")) {
    log.step("[Job Summary] Campus discovery page — selecting UCSD...");
    await safeClick(jobSummary.campusDiscoveryUcsdLink(page), {
      timeout: 10_000,
      label: "ucpath job summary campus discovery ucsd link",
    });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

    if (!page.url().includes("WF_JOB_SUMMARY")) {
      log.step("[Job Summary] Re-navigating to Job Summary after campus selection...");
      await page.goto(JOB_SUMMARY_URL, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    }
  }
  log.success("[Job Summary] Page loaded");
}

export async function searchJobSummary(
  page: Page,
  emplId: string,
  opts: { preferredEmplRecord?: string; jobCodeHint?: string } = {},
): Promise<boolean> {
  const root = await getFormRoot(page);

  log.step(`[Job Summary] Searching for Empl ID: ${emplId}`);
  await safeFill(jobSummary.emplIdInput(root), emplId, {
    timeout: 10_000,
    label: "ucpath job summary empl id",
  });
  await safeClick(jobSummary.searchButton(root), {
    timeout: 10_000,
    label: "ucpath job summary search button",
  });

  const psFrame = page.frameLocator("#main_target_win0");
  await waitForPeopleSoftProcessing(psFrame, 15_000);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  const noResults = await root
    .getByText("No matching values were found.")
    .count()
    .catch(() => 0);
  if (noResults > 0) {
    log.warn(`[Job Summary] No matching values for Empl ID ${emplId} — Workforce Job Summary search returned empty.`);
    return false;
  }
  log.success(`[Job Summary] Results loaded for ${emplId}`);

  await ensureJobSummaryDetailPage(page, root, emplId, opts);
  return true;
}

async function isOnJobSummaryDetailPage(root: Locator): Promise<boolean> {
  const [nameCount, tabCount] = await Promise.all([
    jobSummary.personName(root).count().catch(() => 0),
    jobSummary.workLocationTab(root).count().catch(() => 0),
  ]);
  return nameCount > 0 || tabCount > 0;
}

async function waitForDetailPage(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await isOnJobSummaryDetailPage(await getFormRoot(page))) return true;
    if (Date.now() >= deadline) return false;
    await page.waitForTimeout(400);
  }
}

async function ensureJobSummaryDetailPage(
  page: Page,
  root: Locator,
  emplId: string,
  opts: { preferredEmplRecord?: string; jobCodeHint?: string } = {},
): Promise<void> {
  if (await waitForDetailPage(page, 3_000)) return;

  const scopedRows = jobSummary.searchResultRows(root);
  const scopedTotal = await scopedRows.count().catch(() => 0);
  if (scopedTotal > 0) {
    log.step(`[Job Summary] Search-results grid for EID ${emplId} (${scopedTotal} row(s)) — scanning row statuses`);

    const scanned = await scopedRows
      .evaluateAll((trs) =>
        trs.map((tr) => {
          const getSpan = (prefix: string) => {
            const el = tr.querySelector(`span[id*="${prefix}"]`);
            return el?.textContent?.trim() ?? "";
          };
          const tds = Array.from(tr.querySelectorAll("td")).map((td) =>
            (td.textContent ?? "").replace(/\s+/g, " ").trim(),
          );
          return {
            status: getSpan("PTS_CFG_CL_RSLT_NUI_SRCH13") || tds[13] || "",
            emplRecord: getSpan("PTS_CFG_CL_RSLT_NUI_SRCH1") || tds[1] || "",
            jobCode: getSpan("PTS_CFG_CL_RSLT_NUI_SRCH11") || tds[11] || "",
          };
        }),
      )
      .catch(() => null);

    const statuses: string[] = [];
    const nonTerminated: number[] = [];
    const rowRecords: string[] = [];
    const rowJobCodes: string[] = [];

    for (let i = 0; i < scopedTotal; i++) {
      const row = scopedRows.nth(i);
      let statusText = scanned?.[i]?.status;
      if (statusText === undefined || statusText === "") {
        statusText = (
          await jobSummary.rowHrStatusCell(row).textContent({ timeout: 2_000 }).catch(() => "")
        )?.trim() ?? "";
      }
      let emplRecord = scanned?.[i]?.emplRecord;
      if (emplRecord === undefined || emplRecord === "" || !/^\d+$/.test(emplRecord)) {
        emplRecord = (
          await jobSummary.rowEmplRecordCell(row).textContent({ timeout: 1_000 }).catch(() => "")
        )?.trim() ?? "";
      }
      let jobCode = scanned?.[i]?.jobCode;
      if (jobCode === undefined || jobCode === "" || !/^\d{6}$/.test(jobCode)) {
        jobCode = (
          await jobSummary.rowJobCodeCell(row).textContent({ timeout: 1_000 }).catch(() => "")
        )?.trim() ?? "";
      }

      statuses.push(statusText || "unknown");
      rowRecords.push(emplRecord);
      rowJobCodes.push(jobCode);

      if (/terminat/i.test(statusText)) {
        log.debug(`[Job Summary] Row ${i + 1}/${scopedTotal} (record=${emplRecord || "?"}, job=${jobCode || "?"}) terminated — skipping`);
        continue;
      }
      nonTerminated.push(i);
    }
    let rowIndex: number;
    if (opts.jobCodeHint) {
      const chosen = selectWorkforceJobForKuali(emplId, opts.jobCodeHint, Array.from({ length: scopedTotal }, (_, index) => ({
        index,
        emplRecord: rowRecords[index] ?? "",
        jobCode: rowJobCodes[index] ?? "",
        hrStatus: statuses[index] ?? "",
      })));
      rowIndex = chosen.index;
      log.step(
        `[Job Summary] Kuali job ${opts.jobCodeHint} matches row ${rowIndex + 1}/${scopedTotal} ` +
        `(record ${chosen.emplRecord}, ${chosen.hrStatus || "no status"}, job ${chosen.jobCode})`,
      );
    } else if (nonTerminated.length === 0) {
      throw new Error(
        `[Job Summary] Multi-row grid for EID ${emplId}: all ${scopedTotal} rows were Terminated — no actionable row to drill into. Verify the EID in Kuali Build, or the employee may already be fully separated.`,
      );
    } else if (nonTerminated.length === 1) {
      rowIndex = nonTerminated[0];
    } else if (opts.preferredEmplRecord !== undefined) {
      const matches = nonTerminated.filter((idx) => rowRecords[idx] === opts.preferredEmplRecord);
      if (matches.length !== 1) {
        throw new Error(
          `[Job Summary] Multi-row grid for EID ${emplId}: requested Empl Record '${opts.preferredEmplRecord}' was not found among active rows (active rows: ${nonTerminated.map((idx) => `row ${idx + 1} [Empl Rec ${rowRecords[idx]}, Job ${rowJobCodes[idx]}]`).join(", ")}). Refusing to proceed with wrong job.`,
        );
      }
      rowIndex = matches[0];
      log.step(
        `[Job Summary] Disambiguated concurrent active jobs for EID ${emplId}: selected row ${rowIndex + 1}/${scopedTotal} with requested Empl Record ${opts.preferredEmplRecord} (job code ${rowJobCodes[rowIndex]})`,
      );
    } else {
      throw new Error(
        `[Job Summary] Multi-row grid for EID ${emplId}: ${nonTerminated.length} non-terminated rows found `
        + `(concurrent jobs) — row statuses: ${statuses.join(", ")}. Cannot determine which job is being `
        + `separated without disambiguation; resolve the correct position/job manually before re-running.`,
      );
    }

    const row = scopedRows.nth(rowIndex);
    log.step(`[Job Summary] Drilling into row ${rowIndex + 1}/${scopedTotal} (status='${statuses[rowIndex]}', record='${rowRecords[rowIndex]}', job='${rowJobCodes[rowIndex]}')`);
    await safeClick(jobSummary.rowDrillInLink(row), {
      timeout: 10_000,
      label: "ucpath job summary row drill-in link",
    });
    if (await waitForDetailPage(page, 10_000)) return;
  }

  const drillLinks = jobSummary.resultDrillLinks(root);
  const linkCount = await drillLinks.count().catch(() => 0);
  if (linkCount > 0) {
    log.step(`[Job Summary] Results layout not matched by the grid probe — drilling via the first of ${linkCount} EMPLID link(s) for EID ${emplId}`);
    await safeClick(drillLinks.first(), {
      timeout: 10_000,
      label: "ucpath job summary results emplid drill link",
    });
    if (await waitForDetailPage(page, 10_000)) return;
  }

  throw new Error(
    `[Job Summary] Could not reach the Workforce Job Summary detail page for EID ${emplId} after searching — ` +
    `the search returned results but neither the detail header/tabs nor a drillable result row resolved ` +
    `(scoped rows=${scopedTotal}, EMPLID links=${linkCount}). The live results layout likely needs its ` +
    `grid / drill-in selectors re-mapped against the real page.`,
  );
}

export interface FrozenGridDump {
  left: Array<{ id: string; rows: string[][] }>;
  right: Array<{ id: string; rows: string[][] }>;
}

export interface FrozenGridRow {
  effectiveDate: string;
  cells: string[];
}

const MMDDYYYY_CELL = /^\d{1,2}\/\d{1,2}\/\d{4}$/;

async function readFrozenGridDump(page: Page): Promise<FrozenGridDump> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>("#main_target_win0");
    const doc = (frame && frame.contentDocument) || document;
    const tables = Array.from(doc.querySelectorAll("table"));
    return {
      left: tables
        .filter((t) => /^tdgbl/.test(t.id))
        .map((t) => ({
          id: t.id,
          rows: Array.from(t.rows).map((tr) =>
            Array.from(tr.cells).map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()),
          ),
        })),
      right: tables
        .filter((t) => /^tdgbr/.test(t.id))
        .map((t) => ({
          id: t.id,
          rows: Array.from(t.rows).map((tr) =>
            Array.from(tr.cells).map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()),
          ),
        })),
    };
  });
}

export function pairFrozenGridRows(dump: FrozenGridDump): FrozenGridRow[] {
  const lefts = dump.left.filter((t) => t.rows.length > 0);
  if (lefts.length === 0) return [];
  if (lefts.length > 1) {
    throw new Error(
      `pairFrozenGridRows: expected ONE frozen-left grid table, found ${lefts.length} ` +
        `(${lefts.map((t) => t.id).join(", ")}) — ambiguous Workforce Job Summary grid; re-map before trusting any row.`,
    );
  }
  const left = lefts[0];
  const suffix = left.id.replace(/^tdgbl/, "");
  const right = dump.right.find((t) => t.id.replace(/^tdgbr/, "") === suffix);
  if (!right || right.rows.length === 0) return [];
  if (right.rows.length !== left.rows.length) {
    throw new Error(
      `pairFrozenGridRows: frozen-left table '${left.id}' has ${left.rows.length} row(s) but right table ` +
        `'${right.id}' has ${right.rows.length} — cannot zip Effective Dates onto job rows; refusing to guess.`,
    );
  }
  const width = Math.max(...left.rows.map((r) => r.length));
  const dateCols: number[] = [];
  for (let c = 0; c < width; c++) {
    if (left.rows.every((r) => MMDDYYYY_CELL.test(r[c] ?? ""))) dateCols.push(c);
  }
  if (dateCols.length !== 1) {
    throw new Error(
      `pairFrozenGridRows: expected exactly ONE all-dates (Effective Date) column in frozen-left table ` +
        `'${left.id}', found ${dateCols.length} (first row: ${JSON.stringify(left.rows[0])}) — ` +
        `the frozen column layout moved; re-map before trusting any row.`,
    );
  }
  const dateCol = dateCols[0];
  return left.rows.map((l, i) => ({ effectiveDate: l[dateCol], cells: right.rows[i] }));
}

export function workLocationRowsFromGrid(rows: FrozenGridRow[]): WorkLocationRow[] {
  const POS = /^\d{7,8}$/;
  return rows.map((row, i) => {
    const p = row.cells.findIndex((c) => POS.test(c));
    if (p < 0 || row.cells.length < p + 5) {
      throw new Error(
        `workLocationRowsFromGrid: Work Location row ${i + 1} has no Position Number anchor ` +
          `(cells: ${JSON.stringify(row.cells)}) — grid layout drift; re-map before trusting any row.`,
      );
    }
    return {
      effectiveDate: row.effectiveDate,
      deptId: row.cells[p + 3] ?? "",
      departmentDescription: row.cells[p + 4] ?? "",
      positionNumber: row.cells[p],
    };
  });
}

export function jobInfoRowsFromGrid(rows: FrozenGridRow[]): JobInfoRow[] {
  const JOBCODE = /^\d{6}$/;
  return rows.map((row, i) => {
    if (!JOBCODE.test(row.cells[0] ?? "")) {
      throw new Error(
        `jobInfoRowsFromGrid: Job Information row ${i + 1} does not start with a 6-digit Job Code ` +
          `(cells: ${JSON.stringify(row.cells)}) — grid layout drift; re-map before trusting any row.`,
      );
    }
    return {
      effectiveDate: row.effectiveDate,
      jobCode: row.cells[0],
      jobDescription: row.cells[1] ?? "",
    };
  });
}

export async function pollForGridScan<T>(
  scan: () => Promise<T>,
  ready: (scan: T) => boolean,
  opts: { attempts: number; intervalMs: number; sleep: (ms: number) => Promise<void> },
): Promise<T> {
  let last = await scan();
  for (let attempt = 1; attempt < opts.attempts && !ready(last); attempt++) {
    await opts.sleep(opts.intervalMs);
    last = await scan();
  }
  return last;
}

export interface WorkLocationRow {
  effectiveDate: string;
  deptId: string;
  departmentDescription: string;
  positionNumber: string;
}

export function effectiveDateKey(mmddyyyy: string): number | null {
  const m = mmddyyyy.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return Number(m[3]) * 10000 + Number(m[1]) * 100 + Number(m[2]);
}

export const workLocationDateKey = effectiveDateKey;

export function pickEffectiveDatedRow<T extends { effectiveDate: string }>(
  rows: T[],
  separationDate?: string,
): T | null {
  if (rows.length === 0) return null;
  const dated = rows
    .map((r) => ({ r, key: effectiveDateKey(r.effectiveDate) }))
    .filter((x): x is { r: T; key: number } => x.key !== null);

  if (dated.length === 0) {
    throw new Error(
      `pickEffectiveDatedRow: none of the ${rows.length} row(s) had a parseable Effective Date `
      + `(expected MM/DD/YYYY) — cannot determine which row is in effect. Row effectiveDate values: `
      + `${rows.map((r) => JSON.stringify(r.effectiveDate)).join(", ")}. `
      + `The Work Location/Job Information grid or its frozen-column date zip likely needs re-mapping.`,
    );
  }

  const sepKey = separationDate ? effectiveDateKey(separationDate) : null;
  if (sepKey === null) {
    return dated.reduce((a, b) => (b.key >= a.key ? b : a)).r;
  }

  const atOrBefore = dated.filter((x) => x.key <= sepKey);
  if (atOrBefore.length > 0) {
    return atOrBefore.reduce((a, b) => (b.key >= a.key ? b : a)).r;
  }
  return dated.reduce((a, b) => (b.key <= a.key ? b : a)).r;
}

export function pickWorkLocationRow(
  rows: WorkLocationRow[],
  separationDate?: string,
): WorkLocationRow | null {
  return pickEffectiveDatedRow(rows, separationDate);
}

export async function extractWorkLocation(
  page: Page,
  opts: { separationDate?: string } = {},
): Promise<{ deptId: string; departmentDescription: string; positionNumber?: string }> {
  const root = await getFormRoot(page);

  log.step("[Job Summary] Clicking Work Location tab...");
  const psFrame = page.frameLocator("#main_target_win0");

  const frameCount = page.frames().length;
  const url = page.url();
  const rootCountCheck = await root.count().catch(() => -1);
  log.debug(
    `[Job Summary] pre-click state: url=${url} frames=${frameCount} root-matches=${rootCountCheck}`,
  );

  await waitForPeopleSoftProcessing(psFrame, 15_000).catch(() => {});

  const clickOnce = async (): Promise<void> => {
    await dismissPeopleSoftModalMask(page);
    const attemptRoot = await getFormRoot(page);
    await safeClick(jobSummary.workLocationTab(attemptRoot), {
      timeout: 15_000,
      label: "ucpath job summary work location tab",
    });
  };

  try {
    await clickOnce();
  } catch (e) {
    const classified = classifyPlaywrightError(e);
    log.warn(
      `[Job Summary] Work Location tab click flaked (${classified.kind}) — retrying once. url=${page.url()}: ${errorMessage(e)}`,
    );
    await page.waitForTimeout(2_000);
    await waitForPeopleSoftProcessing(psFrame, 15_000).catch(() => {});
    await clickOnce();
  }
  await waitForPeopleSoftProcessing(psFrame, 15_000);

  log.step("[Job Summary] Extracting department (all Work Location rows)...");

  const rows: WorkLocationRow[] = await pollForGridScan(
    async () => workLocationRowsFromGrid(pairFrozenGridRows(await readFrozenGridDump(page))),
    (scan) => scan.length > 0,
    {
      attempts: JOB_INFO_POLL_ATTEMPTS,
      intervalMs: JOB_INFO_POLL_INTERVAL_MS,
      sleep: (ms) => sleep(ms),
    },
  );

  for (const r of rows) {
    log.debug(
      `[Job Summary]   Work Location row: eff=${r.effectiveDate || "<none>"} ` +
      `deptId=${r.deptId || "<none>"} dept="${r.departmentDescription || "<none>"}" pos=${r.positionNumber}`,
    );
  }

  const picked = pickWorkLocationRow(rows, opts.separationDate);
  if (!picked) {
    log.warn("[Job Summary] No Work Location rows found — department blank");
    return { deptId: "", departmentDescription: "" };
  }
  log.step(
    `  Picked Work Location row (eff ${picked.effectiveDate || "<no date>"}` +
    (opts.separationDate ? `, latest ≤ separation ${opts.separationDate}` : ", latest") +
    `): Dept ID ${picked.deptId}, Department "${picked.departmentDescription}"`,
  );
  return { deptId: picked.deptId, departmentDescription: picked.departmentDescription, positionNumber: picked.positionNumber };
}

export interface JobInfoScan {
  jobCode: string;
  jobDescription: string;
}

export interface JobInfoRow extends JobInfoScan {
  effectiveDate: string;
}

const JOB_INFO_POLL_ATTEMPTS = 20;
const JOB_INFO_POLL_INTERVAL_MS = 500;

export async function pollForJobInfoScan(
  scan: () => Promise<JobInfoRow[]>,
  opts: {
    attempts: number;
    intervalMs: number;
    sleep: (ms: number) => Promise<void>;
  },
): Promise<JobInfoRow[]> {
  return pollForGridScan(scan, (rows) => rows.some((r) => r.jobCode), opts);
}

export async function extractJobInfo(
  page: Page,
  opts: { separationDate?: string } = {},
): Promise<JobInfoScan> {
  log.step("[Job Summary] Clicking Job Information tab...");
  await dismissPeopleSoftModalMask(page);
  const root = await getFormRoot(page);
  await safeClick(jobSummary.jobInformationTab(root), {
    timeout: 10_000,
    label: "ucpath job summary job information tab",
  });
  const psFrame2 = page.frameLocator("#main_target_win0");
  await waitForPeopleSoftProcessing(psFrame2, 15_000);

  log.step("[Job Summary] Extracting job code (all Job Information rows)...");

  const rows = await pollForJobInfoScan(
    async () => jobInfoRowsFromGrid(pairFrozenGridRows(await readFrozenGridDump(page))),
    {
      attempts: JOB_INFO_POLL_ATTEMPTS,
      intervalMs: JOB_INFO_POLL_INTERVAL_MS,
      sleep: (ms) => sleep(ms),
    },
  );

  for (const r of rows) {
    log.debug(
      `[Job Summary]   Job Information row: eff=${r.effectiveDate || "<none>"} ` +
      `jobCode=${r.jobCode || "<none>"} desc="${r.jobDescription || "<none>"}"`,
    );
  }

  const picked = pickEffectiveDatedRow(rows, opts.separationDate);
  if (!picked) {
    log.step("  Job Code: <none>");
    log.step("  Description: <none>");
    return { jobCode: "", jobDescription: "" };
  }
  log.step(
    `  Picked Job Information row (eff ${picked.effectiveDate || "<no date>"}` +
    (opts.separationDate ? `, latest ≤ separation ${opts.separationDate}` : ", latest") +
    `): Job Code ${picked.jobCode || "<none>"}, Description "${picked.jobDescription || "<none>"}"`,
  );
  return { jobCode: picked.jobCode, jobDescription: picked.jobDescription };
}

export async function extractEmployeeName(page: Page): Promise<string> {
  const root = await getFormRoot(page);
  const name = (
    await jobSummary
      .personName(root)
      .textContent({ timeout: 5_000 })
      .catch(() => "")
  )?.trim() ?? "";
  log.step(`[Job Summary] Detail-page name: ${name || "<none>"}`);
  return name;
}

export async function getJobSummaryIdentity(
  page: Page,
  emplId: string,
  opts: {
    separationDate?: string;
    resolveJob?: boolean;
    preferredEmplRecord?: string;
    jobCodeHint?: string;
  } = {},
): Promise<JobSummaryIdentity> {
  await navigateToWorkforceJobSummary(page);
  const found = await searchJobSummary(page, emplId, {
    preferredEmplRecord: opts.preferredEmplRecord,
    jobCodeHint: opts.jobCodeHint,
  });
  if (!found) {
    return { found: false, name: "", data: null };
  }

  const name = await extractEmployeeName(page);
  const workLocation = await extractWorkLocation(page, { separationDate: opts.separationDate });
  const jobInfo = await extractJobInfo(page, { separationDate: opts.separationDate });

  if (!workLocation.deptId || !workLocation.departmentDescription) {
    throw new Error(
      `Workforce Job Summary found EID '${emplId}' but could not extract a Department ID / Description `
      + `from the Work Location tab (deptId='${workLocation.deptId || "<empty>"}', departmentDescription='${workLocation.departmentDescription || "<empty>"}'). `
      + `The Work Location grid likely did not render in time, or no row matched the separation date. `
      + `Re-run; if it recurs, re-verify the Work Location tab selector / grid layout on the live page.`,
    );
  }

  if (!jobInfo.jobCode) {
    throw new Error(
      `Workforce Job Summary found EID '${emplId}' but could not extract a Payroll Title Code `
      + `from the Job Information tab (job code empty after polling the grid). The Job Information `
      + `grid likely did not render in time, or the job code is not the expected 6-digit format. `
      + `Re-run; if it recurs, re-verify the Job Information tab selector / grid layout on the live page.`,
    );
  }

  let emplRecord: string | undefined;
  if (opts.resolveJob) {
    const dump = await readFrozenGridDump(page);
    const grids = dump.left.filter((grid) => grid.rows.length > 0);
    if (grids.length !== 1) throw new Error(`Cannot identify the employment-record grid for ${emplId}`);
    const records = new Set(grids[0].rows.map((row) => row[1]));
    if (records.size !== 1 || !/^\d+$/.test([...records][0])) throw new Error(`Cannot identify one employment record for ${emplId}`);
    emplRecord = [...records][0];
    if (opts.preferredEmplRecord !== undefined && emplRecord !== opts.preferredEmplRecord) {
      throw new Error(
        `Job Summary detail page for ${emplId} resolved Empl Record '${emplRecord}', but requested Empl Record was '${opts.preferredEmplRecord}'`,
      );
    }
    if (!workLocation.positionNumber) throw new Error(`No position number for ${emplId}, record ${emplRecord}`);
  }
  return {
    found: true,
    name,
    data: {
      ...(opts.resolveJob ? { emplRecord, positionNumber: workLocation.positionNumber } : {}),
      deptId: workLocation.deptId,
      departmentDescription: workLocation.departmentDescription,
      jobCode: jobInfo.jobCode,
      jobDescription: jobInfo.jobDescription,
    },
  };
}

export async function getJobSummaryData(
  page: Page,
  emplId: string,
): Promise<JobSummaryData> {
  const identity = await getJobSummaryIdentity(page, emplId);
  if (!identity.found || !identity.data) {
    throw new Error(
      `Workforce Job Summary returned no results for EID '${emplId}'. `
      + `Verify the EID in the upstream record (e.g. Kuali Build) is correct — `
      + `this workflow does not auto-correct via cross-source fallbacks.`,
    );
  }
  return identity.data;
}

interface JobHistoryGridRow extends FrozenGridRow {
  emplRecord: string;
  sequence: number;
}

export interface WorkforceJobHistoryRow {
  effectiveDate: string;
  sequence: number;
  jobCode: string;
  positionNumber: string;
  hourlyRate: number | null;
  action: string;
  actionReason: string;
}

export async function readJobHistoryGrid(
  page: Page,
  tab: (root: Locator) => Locator,
  column: Parameters<typeof jobSummary.historyColumnHeader>[1],
): Promise<JobHistoryGridRow[]> {
  const root = await getFormRoot(page);
  await dismissPeopleSoftModalMask(page);
  await safeClick(tab(root), { label: `Workforce Job Summary tab with ${column}` });
  await jobSummary.historyColumnHeader(root, column).waitFor({ state: "visible", timeout: 10_000 });
  const dump = await pollForGridScan(
    () => readFrozenGridDump(page),
    (value) => value.left.some((table) => table.rows.length > 0) && value.right.some((table) => table.rows.length > 0),
    { attempts: JOB_INFO_POLL_ATTEMPTS, intervalMs: JOB_INFO_POLL_INTERVAL_MS, sleep },
  );
  const paired = pairFrozenGridRows(dump);
  const range = (await jobSummary.historyGridRange(root).textContent({ timeout: 5_000 }))?.trim();
  const total = Number(range?.match(/ of (\d+)$/)?.[1]);
  if (paired.length === 0 || !/^1(?:-| of )/.test(range ?? "") || paired.length !== total) {
    throw new Error(`Workforce Job Summary history is incomplete (grid range ${range}, ${paired.length} rows loaded)`);
  }
  const left = dump.left.find((table) => table.rows.length > 0);
  if (!left) throw new Error("Workforce Job Summary is missing the frozen history columns");
  return paired.map((row, index) => {
    const [, emplRecord, effectiveDate, sequence] = left.rows[index];
    if (!/^\d+$/.test(emplRecord) || effectiveDate !== row.effectiveDate || !/^\d+$/.test(sequence)) {
      throw new Error(`Workforce Job Summary history has unreadable record or sequence on row ${index + 1}`);
    }
    return { ...row, emplRecord, sequence: Number(sequence) };
  });
}

export function parseWorkforceGeneralAction(cells: readonly string[]) {
  const [action, actionReason] = cells;
  const validWidth = cells.length === 4 || (cells.length === 5 && cells[4] === "");
  return action && validWidth ? { action, actionReason } : null;
}

export async function readWorkforceJobHistory(
  page: Page,
  emplId: string,
  emplRecord: string,
  capture: (label: string) => Promise<void>,
): Promise<WorkforceJobHistoryRow[]> {
  await navigateToWorkforceJobSummary(page);
  if (!await searchJobSummary(page, emplId, { preferredEmplRecord: emplRecord })) {
    throw new Error(`Workforce Job Summary found no job for EID ${emplId}, record ${emplRecord}`);
  }
  await jobSummary.detailEmployeeId(await getFormRoot(page), emplId).waitFor({ state: "visible", timeout: 5_000 });

  const general = await readJobHistoryGrid(page, jobSummary.generalTab, "Action");
  await capture("workforce-job-summary-actions");
  const jobInfo = await readJobHistoryGrid(page, jobSummary.jobInformationTab, "Job Code");
  await capture("workforce-job-summary-job-information");
  const locations = await readJobHistoryGrid(page, jobSummary.workLocationTab, "Position Number");
  await capture("workforce-job-summary-work-location");
  const compensation = await readJobHistoryGrid(page, jobSummary.compensationTab, "Hourly Rate");
  const hourlyRateColumn = await jobSummary.historyColumnHeader(await getFormRoot(page), "Hourly Rate")
    .evaluate((header) => header instanceof HTMLTableCellElement ? header.cellIndex : -1, undefined, { timeout: 5_000 });
  if (hourlyRateColumn < 0) throw new Error("Workforce Job Summary Hourly Rate column could not be identified");
  await capture("workforce-job-summary-compensation");
  const key = (row: JobHistoryGridRow) => `${row.emplRecord}/${row.effectiveDate}/${row.sequence}`;
  const selected = (rows: JobHistoryGridRow[]) => rows.filter((row) => row.emplRecord === emplRecord);
  const actions = selected(general);
  const jobs = selected(jobInfo);
  const positions = selected(locations);
  const jobCodes = jobInfoRowsFromGrid(jobs);
  const positionNumbers = workLocationRowsFromGrid(positions);
  const rates = selected(compensation);
  const ratesByKey = new Map(rates.map((row) => {
    const raw = row.cells[hourlyRateColumn];
    if (raw === undefined) throw new Error(`Workforce Job Summary missing Hourly Rate cell on ${key(row)}`);
    const rate = Number(raw.replaceAll(",", ""));
    const valid = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw) && Number.isFinite(rate) && rate > 0;
    return [key(row), valid ? rate : null];
  }));
  const codesByKey = new Map(jobs.map((row, index) => [key(row), jobCodes[index].jobCode]));
  const positionsByKey = new Map(positions.map((row, index) => [key(row), positionNumbers[index].positionNumber]));
  if (
    actions.length === 0 || actions.length !== jobs.length || actions.length !== positions.length ||
    new Set(actions.map(key)).size !== actions.length ||
    codesByKey.size !== actions.length || positionsByKey.size !== actions.length ||
    rates.length !== actions.length || ratesByKey.size !== actions.length
  ) {
    throw new Error(`Workforce Job Summary tabs disagree for EID ${emplId}, record ${emplRecord}`);
  }
  return actions.map((row) => {
    const jobCode = codesByKey.get(key(row));
    const positionNumber = positionsByKey.get(key(row));
    const hourlyRate = ratesByKey.get(key(row));
    const action = parseWorkforceGeneralAction(row.cells);
    if (!jobCode || !positionNumber || hourlyRate === undefined || !action) {
      throw new Error(`Workforce Job Summary tabs have missing history for EID ${emplId} on ${key(row)}`);
    }
    return { effectiveDate: row.effectiveDate, sequence: row.sequence, jobCode, positionNumber, hourlyRate, ...action };
  });
}
