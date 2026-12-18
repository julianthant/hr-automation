import { SharePointDownloadButton } from "@/components/run-modal/SharePointDownloadButton";

export function QueueEmptyCta({ workflow }: { workflow: string }) {
  if (workflow === "sharepoint-download") {
    return (
      <div className="flex flex-col items-center gap-2">
        <SharePointDownloadButton variant="labeled" />
        <p className="text-xs text-muted-foreground">
          Downloads land in the roster folder every roster-backed run reads.
        </p>
      </div>
    );
  }

  return null;
}
