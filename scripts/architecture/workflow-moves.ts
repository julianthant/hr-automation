const locations: Record<string, string> = {
  "src/domain/identity/person-name-batch.ts": "packages/workflows/src/definitions/person-lookup/name-batch.ts",
  "src/core/index.ts": "packages/workflows/src/registration.ts",
  "src/core/workflow-loaders.ts": "packages/workflows/src/catalog.ts",
  "src/core/dispatch.ts": "packages/operations/src/dispatch.ts",
  "src/desktop/setup.ts": "packages/workflows/src/setup.ts",
  "src/tracker/dashboard/workflows.ts": "packages/workflows/src/metadata.ts",
  "src/tracker/tasks/http.ts": "packages/operations/src/dependencies.ts",
  "src/tracker/dashboard/oath-upload/http.ts": "packages/operations/src/oath-upload.ts",
  "src/services/capture/mobile.html": "packages/operations/src/capture/mobile.html",
  "src/tracker/dashboard/capture-service.ts": "packages/operations/src/capture/service.ts",
  "src/tracker/dashboard/capture-state.ts": "packages/operations/src/capture/state.ts",
};

export function workflowDestination(path: string): string | undefined {
  if (Object.hasOwn(locations, path)) return locations[path];
  if (/^src\/workflows\/person-lookup\/(lookup|outcome|crm-search)\.ts$/.test(path)) {
    return path.replace("src/workflows/", "packages/workflows/src/shared/");
  }
  if (path.startsWith("src/workflows/")) return path.replace("src/workflows/", "packages/workflows/src/definitions/");
  if (path.startsWith("src/core/e2e/")) return path.replace("src/core/", "packages/workflows/src/");
  if (path.startsWith("src/services/ocr/forms/")) return path.replace("src/services/ocr/", "packages/workflows/src/");
  if (/^src\/tracker\/tasks\/(scheduler|ocr-continuation)\.ts$/.test(path)) return path.replace("src/tracker/", "packages/workflows/src/");
  if (/^src\/(control|tracker\/alerts)\/.*\.ts$/.test(path)) return path.replace(/^src\/(tracker\/)?/, "packages/operations/src/");
  if (/^src\/tracker\/dashboard\/(ocr\/.*|run-launch|run-source|sweeps|uploads)\.ts$/.test(path)) {
    return path.replace("src/tracker/dashboard/", "packages/operations/src/");
  }
  if (/^src\/domain\/(dates|identity-approval|identity\/ssn|ocr-prep-cancel|workflow-error|(?:i9-check|oath-signature|person-lookup|process-eid|separations|sharepoint-download)-status)\.ts$/.test(path)) {
    return path.replace("src/domain/", "packages/domain/src/");
  }
}
