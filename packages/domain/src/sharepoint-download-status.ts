export interface SharePointDownloadJobStatus {
  queueId: string;
  id: string;
  label: string;
  state: "running" | "queued";
  createdAt: string;
}

export interface SharePointDownloadCompletion {
  id: string;
  ts: string;
  ok: boolean;
  path?: string;
  filename?: string;
  error?: string;
}

export interface SharePointDownloadStatus {
  inFlight: boolean;
  inFlightId: string | null;
  current: (SharePointDownloadJobStatus & { state: "running" }) | null;
  queued: Array<SharePointDownloadJobStatus & { state: "queued" }>;
  lastCompletion: SharePointDownloadCompletion | null;
}
