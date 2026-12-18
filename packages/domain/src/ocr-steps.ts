export const OCR_LIVE_STEPS = [
  "loading-roster",
  "ocr",
  "person-lookup",
  "awaiting-approval",
] as const satisfies string[];

export const OCR_RETIRED_STEP_FOLD: Readonly<Record<string, string>> = {
  matching: "ocr",
  disambiguating: "ocr",
};

export const OCR_CANONICAL_STEP_ORDER: readonly string[] = [
  "loading-roster",
  "ocr",
  "matching",
  "disambiguating",
  "person-lookup",
  "verification",
  "awaiting-approval",
];
