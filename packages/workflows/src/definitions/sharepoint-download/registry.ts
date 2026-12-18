export interface SharePointDownloadSpec {
  id: string;
  label: string;
  description?: string;
  envVar: string;
  outDir?: string;
  filenameBase?: string;
}

export const SHAREPOINT_DOWNLOADS: readonly SharePointDownloadSpec[] = [
  {
    id: "onboarding",
    label: "Onboarding Roster",
    description: "New-hire spreadsheet used by onboarding + emergency-contact",
    envVar: "ONBOARDING_ROSTER_URL",
    filenameBase: "OnboardingRoster",
  },
] as const;

export function getDownloadSpec(id: string): SharePointDownloadSpec | undefined {
  return SHAREPOINT_DOWNLOADS.find((s) => s.id === id);
}

export function listDownloadIds(): string[] {
  return SHAREPOINT_DOWNLOADS.map((s) => s.id);
}
