export type HotImportMeta = ImportMeta & {
  hot?: { dispose: (cleanup: () => void) => void };
};
