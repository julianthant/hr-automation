import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import {
  searchCrmOnboardingRecords,
  selectLatestResult,
  extractField,
  navigateToSection,
  readOnboardingOathHistory,
  ExtractionError,
} from "@hr-automation/systems/crm";

export interface CrmOathVerification {
  matched: boolean;
  oathSigned: boolean;
  signedDate: string | null;
  signedTime: string | null;
  processStage: string | null;
}

export interface CrmGateDecision {
  skip: boolean;
  skipReason: string | null;
  crmOnboarding: string;
  signedDate: string | null;
  signedTime: string | null;
}

const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D/g, "");

export function decideCrmGate(v: CrmOathVerification): CrmGateDecision {
  if (!v.matched) {
    return {
      skip: true,
      skipReason: "No CRM onboarding record",
      crmOnboarding: "No record",
      signedDate: null,
      signedTime: null,
    };
  }
  if (!v.oathSigned) {
    return {
      skip: true,
      skipReason: "Oath not signed in onboarding",
      crmOnboarding: v.processStage ? `Not signed (${v.processStage})` : "Not signed",
      signedDate: null,
      signedTime: null,
    };
  }
  if (!v.signedDate) {
    throw new Error(
      "CRM shows the oath signed but the history timestamp was unparseable — " +
        "refusing to substitute today's date; check the CRM onboarding-history row format",
    );
  }
  return {
    skip: false,
    skipReason: null,
    crmOnboarding: v.processStage ? `Verified (${v.processStage})` : "Verified",
    signedDate: v.signedDate,
    signedTime: v.signedTime,
  };
}

async function selectLatestResultOrEmpty(page: Page): Promise<boolean> {
  try {
    await selectLatestResult(page);
    return true;
  } catch (err) {
    if (err instanceof ExtractionError && /no search results/i.test(err.message)) {
      return false;
    }
    throw err;
  }
}

async function tryOpenAndVerify(
  page: Page,
  query: string,
  emplId: string,
): Promise<boolean> {
  await searchCrmOnboardingRecords(page, query);
  if (!(await selectLatestResultOrEmpty(page))) return false;
  const recordEid = digits(await extractField(page, "UCPath Employee ID"));
  const match = recordEid.length > 0 && recordEid === digits(emplId);
  if (!match) {
    log.warn(
      `CRM search for "${query}" opened a record with UCPath ID ${recordEid || "(none)"}, not ${emplId} — not a match.`,
    );
  }
  return match;
}

async function openMatchingRecord(
  page: Page,
  emplId: string,
  name?: string,
): Promise<boolean> {
  if (await tryOpenAndVerify(page, emplId, emplId)) return true;
  const trimmedName = name?.trim();
  if (trimmedName) {
    log.step(`CRM: no EID match — retrying by name "${trimmedName}"...`);
    if (await tryOpenAndVerify(page, trimmedName, emplId)) return true;
  }
  return false;
}

export async function verifyOathInCrm(
  page: Page,
  emplId: string,
  name?: string,
): Promise<CrmOathVerification> {
  const matched = await openMatchingRecord(page, emplId, name);
  if (!matched) {
    return {
      matched: false,
      oathSigned: false,
      signedDate: null,
      signedTime: null,
      processStage: null,
    };
  }
  const processStage = (await extractField(page, "Process Stage"))?.trim() || null;
  await navigateToSection(page, "Onboarding History");
  const history = await readOnboardingOathHistory(page);
  return {
    matched: true,
    oathSigned: history.oathSigned,
    signedDate: history.signedDate,
    signedTime: history.signedTime,
    processStage,
  };
}
