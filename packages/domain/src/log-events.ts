export type LogCategory =
  | "auth"
  | "navigation"
  | "selector"
  | "delegation"
  | "queue"
  | "worker"
  | "operator"
  | "retry"
  | "ocr"
  | "validation"
  | "debug";

export type LogOccasion =
  | "started"
  | "waiting"
  | "retried"
  | "skipped"
  | "recovered"
  | "cancelled"
  | "failed"
  | "completed"
  | "recorded";

export type LogEventName =
  | "delegation:children-spawned"
  | "step:start"
  | "step:done"
  | "ocr:awaiting-approval"
  | "ocr:review-complete"
  | "cancel:requested"
  | "run:terminal"

  | "operation:created"
  | "operation:ocr-status"
  | "operation:approved"
  | "operation:discarded"

  | "data:point";

export interface StructuredLogEvent {
  level: "step" | "success" | "error" | "waiting" | "warn" | "debug";
  message: string;
  category?: LogCategory;
  occasion?: LogOccasion;
  subject?: string;
  system?: string;
  step?: string;
  attempt?: number;
  childWorkflow?: string;
  durationMs?: number;

  event?: LogEventName;

  count?: number;

  dataDirection?: "read" | "write";
  dataField?: string;
  dataLabel?: string;
  dataValue?: string;
  dataNote?: string;
}

export function normalizeLogEvent(event: StructuredLogEvent): StructuredLogEvent {
  return { ...event };
}
