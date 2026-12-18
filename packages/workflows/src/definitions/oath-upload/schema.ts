import { z } from "zod/v4";

export const OathUploadInputSchema = z.object({
  pdfPath:         z.string().min(1).optional(),
  pdfOriginalName: z.string().min(1),
  pdfFileId:       z.string().optional(),
  sessionId:       z.string().min(1),
  pdfHash:         z.string().regex(/^[0-9a-f]{64}$/, "expected sha256 hex (64 lowercase hex chars)").optional(),
  mode:            z.enum(["full", "upload-only"]).default("full"),
  signerItemIds:   z.array(z.string()).optional(),
  dryRun:          z.boolean().optional(),
});

export type OathUploadInput = z.infer<typeof OathUploadInputSchema>;
