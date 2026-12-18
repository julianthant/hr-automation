import type { ProposedStatus } from "./demo-status.js";
import type { DemoWorkflowId } from "./demo-wire.js";

const BULK_FIRST = ["Rowan", "Priya", "Malik", "Sofia", "Jonas", "Aisha", "Teodor", "Lena", "Kwame", "Ines", "Viktor", "Mei", "Odis", "Fatou", "Ansel", "Yara"];
const BULK_LAST = ["Vaszary", "Okonkwo", "Lindqvist", "Marchetti", "Abergel", "Thackeray", "Nwosu", "Halvorsen", "Petrosyan", "Cardoso", "Bergstrom", "Adeyemi"];

const BULK_SHAPES: {
  workflowId: DemoWorkflowId;
  version: number;
  minor: number;
  bumpId: string;
  statuses: ProposedStatus[];
}[] = [
  { workflowId: "emergency-contact", version: 3, minor: 1, bumpId: "chg-ec-4", statuses: ["verifiedDone", "verifiedDone", "verifiedDone", "doneWarnings", "failed"] },
  { workflowId: "separations", version: 6, minor: 0, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "verifiedDone", "doneWarnings", "cancelled"] },
  { workflowId: "onboarding", version: 4, minor: 2, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "verifiedDone", "verifiedDone", "failed"] },
  { workflowId: "work-study", version: 2, minor: 0, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "doneWarnings"] },
  { workflowId: "ocr", version: 8, minor: 0, bumpId: "chg-ocr-9", statuses: ["verifiedDone", "verifiedDone", "doneWarnings"] },
  { workflowId: "oath-signature", version: 5, minor: 1, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "verifiedDone", "cancelled"] },
  { workflowId: "person-lookup", version: 3, minor: 0, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "verifiedDone", "verifiedDone"] },
  { workflowId: "i9-check", version: 1, minor: 0, bumpId: "chg-app-3-0", statuses: ["verifiedDone", "doneWarnings", "failed"] },
];

const BULK_MONTHS = ["Jul", "Jun", "May"];

function bulkValue<T>(values: T[], index: number): T {
  const value = values[index % values.length];
  if (value === undefined) throw new Error("Missing archive fixture at index " + index);
  return value;
}

export function archiveFixture(index: number, rand: () => number) {
  const shape = bulkValue(BULK_SHAPES, index);
  const first = bulkValue(BULK_FIRST, Math.floor(rand() * BULK_FIRST.length));
  const last = bulkValue(BULK_LAST, Math.floor(rand() * BULK_LAST.length));
  return {
    shape,
    name: first + " " + last,
    status: bulkValue(shape.statuses, index),
    month: bulkValue(BULK_MONTHS, index),
  };
}
