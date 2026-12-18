import { z } from "zod/v4";
import { MAX_PARALLEL_WORKERS, MIN_PARALLEL_WORKERS } from "@hr-automation/contracts/run-options";
import { FileAttachmentIdSchema } from "@hr-automation/contracts/file-id";

export const OcrInputSchema = z.object({
  pdfPath:          z.string(),
  pdfOriginalName:  z.string(),
  pdfFileId:        FileAttachmentIdSchema.optional(),
  formType:         z.string(),
  sessionId:        z.string(),
  rosterPath:       z.string().optional(),
  rosterMode:       z.enum(["existing", "download", "wait", "none"]).default("existing"),
  parentRunId:      z.string().optional(),
  parentSubject:    z.string().optional(),
  operationWorkflow: z.string().optional(),
  previousRunId:    z.string().optional(),
  forceResearchAll: z.boolean().optional(),
  dryRun:           z.boolean().optional(),
  runOptions:       z.object({
    parallelWorkers: z.number().int().min(MIN_PARALLEL_WORKERS).max(MAX_PARALLEL_WORKERS).optional(),
  }).optional(),
});

export type OcrInput = z.infer<typeof OcrInputSchema>;
