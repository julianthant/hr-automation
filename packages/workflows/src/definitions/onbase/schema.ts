import { z } from "zod/v4";
import {
  ONBASE_EC_DOCUMENT_TYPE,
  ONBASE_EC_DOCUMENT_NAME,
} from "@hr-automation/systems/onbase";

export const OnbaseInputSchema = z.object({
  ucpathId: z.string().regex(/^\d{5,}$/, "UCPath ID must be numeric (5+ digits)"),
  sourcePage: z.number().int().positive(),
  pdfFileId: z.string().min(1),
  pdfOriginalName: z.string().optional(),
  documentType: z.string().default(ONBASE_EC_DOCUMENT_TYPE),
  documentName: z.string().default(ONBASE_EC_DOCUMENT_NAME),

  employeeName: z.string().optional(),

  lastName: z.string().optional(),
  firstName: z.string().optional(),
  middleName: z.string().optional(),
  suffix: z.string().optional(),
  departmentName: z.string().optional(),
  departmentCode: z.string().optional(),
  viceChancellor: z.string().optional(),
  viceChancellorCode: z.string().optional(),

  sessionId: z.string().optional(),
  dryRun: z.boolean().optional(),
});

export type OnbaseInput = z.infer<typeof OnbaseInputSchema>;
