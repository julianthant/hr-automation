import type { Locator, Page } from "playwright";
import { record } from "./selectors.js";

export type CrmRecordFieldSelectors = {
  thLabelFollowingTd: (page: Page, label: string) => Locator;
  tdLabelFollowingTd: (page: Page, label: string) => Locator;
  cellLabelFollowingTd: (page: Page, label: string) => Locator;
  rowLabelLastCell: (page: Page, label: string) => Locator;
  lightningFieldValue: (page: Page, label: string) => Locator;
};

export function stripLabel(text: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`^\\s*${escaped}\\s*:?\\s*`, "i"), "").trim();
}

export function labelVariants(label: string): string[] {
  const base = label.trim();
  const variants = [base];
  if (!base.endsWith(":")) variants.push(`${base}:`);
  return variants;
}

export interface CrmPersonName {
  firstName: string | null;
  lastName: string | null;
  middleName: string | null;
  livedName: string | null;
}

const NAME_FIELD_LABELS: Record<keyof CrmPersonName, string[]> = {
  firstName: ["First Name", "Legal First Name"],
  lastName: ["Last Name", "Legal Last Name"],
  middleName: ["Middle Name", "Middle Initial"],
  livedName: ["Lived Name", "Lived First Name", "Preferred Name", "Preferred First Name"],
};

export async function extractCrmPersonName(
  page: Page,
  selectors: CrmRecordFieldSelectors = record,
): Promise<CrmPersonName> {
  const pick = async (labels: string[]): Promise<string | null> => {
    for (const label of labels) {
      const value = await extractField(page, label, selectors);
      if (value) return value;
    }
    return null;
  };
  return {
    firstName: await pick(NAME_FIELD_LABELS.firstName),
    lastName: await pick(NAME_FIELD_LABELS.lastName),
    middleName: await pick(NAME_FIELD_LABELS.middleName),
    livedName: await pick(NAME_FIELD_LABELS.livedName),
  };
}

export async function extractField(
  page: Page,
  label: string,
  selectors: CrmRecordFieldSelectors = record,
): Promise<string | null> {
  const buildStrategy = (variant: string) => [
    selectors.thLabelFollowingTd(page, variant),
    selectors.tdLabelFollowingTd(page, variant),
    selectors.cellLabelFollowingTd(page, variant),
    selectors.rowLabelLastCell(page, variant),
    selectors.lightningFieldValue(page, variant),
  ];

  for (const variant of labelVariants(label)) {
    for (const locator of buildStrategy(variant)) {
      try {
        const text = await locator.first().textContent({ timeout: 500 });
        if (text && text.trim()) {
          const value = stripLabel(text.trim(), variant);
          if (value) return value;
        }
      } catch {
        continue;
      }
    }
  }

  return null;
}
