import { z } from "zod";

declare const __HRAUTO_STAGED__: boolean;
const url = z.string().url("url must be a valid URL");

export const SharePointDownloadInputSchema = z.object({
  id: z.string().min(1, "id must not be empty"),
  label: z.string().min(1, "label must not be empty"),
  url: typeof __HRAUTO_STAGED__ === "undefined" ? url : url.optional(),
  outDir: z.string().optional(),
  parentRunId: z.string().optional(),
  filenameBase: z.string().optional(),
});

export type SharePointDownloadInput = z.infer<typeof SharePointDownloadInputSchema>;
