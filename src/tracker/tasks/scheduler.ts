import { startDependencyScheduler as start, runDependencySchedulerTick as tick,
  runDependencySchedulerTickForTrackerDir as tickForDir } from "@hr-automation/runtime/scheduler";
import { applyOcrActiveCheckContinuation, applyOcrEidLookupContinuation } from "./ocr-continuation.js";

const continuations = {
  "ocr-active-check": applyOcrActiveCheckContinuation,
  "ocr-eid-lookup": applyOcrEidLookupContinuation,
};

export const startDependencyScheduler = start.bind(null, continuations);
export const runDependencySchedulerTick = tick.bind(null, continuations);
export const runDependencySchedulerTickForTrackerDir = tickForDir.bind(null, continuations);
