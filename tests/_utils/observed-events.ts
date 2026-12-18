import { z } from "zod";

const trackerRow = z.looseObject({
  id: z.string(),
  status: z.string(),
  workflow: z.string().optional(),
  runId: z.string().optional(),
  parentRunId: z.string().optional(),
  step: z.string().optional(),
  error: z.string().optional(),
  timestamp: z.string().optional(),
  data: z.record(z.string(), z.string()).optional(),
});

const logRow = z.looseObject({
  itemId: z.string().optional(),
  runId: z.string().optional(),
  workflow: z.string().optional(),
  level: z.string().optional(),
  message: z.string().optional(),
});

const eventBatch = z.array(z.looseObject({
  type: z.string(),
  runId: z.string().optional(),
  workflowInstance: z.string().optional(),
}));

export function parseTrackerRow(line: string) {
  return trackerRow.parse(JSON.parse(line));
}

export function parseLogRow(line: string) {
  return logRow.parse(JSON.parse(line));
}

export function parseEventBatch(message: string) {
  return eventBatch.parse(JSON.parse(message));
}
