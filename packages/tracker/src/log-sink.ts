export interface TrackerLogSink {
  warn: (message: string) => void;
  error: (message: string) => void;
}

let sink: TrackerLogSink = {
  warn: () => {},
  error: () => {},
};
let delivering = false;

export function setTrackerLogSink(next: TrackerLogSink): void {
  sink = next;
}

export function trackerWarn(message: string): void {
  deliver("warn", message);
}

export function trackerError(message: string): void {
  deliver("error", message);
}

function deliver(level: keyof TrackerLogSink, message: string): void {
  if (delivering) {
    throw new Error(`Reentrant tracker log delivery (${level}): ${message}`);
  }
  delivering = true;
  try {
    sink[level](message);
  } finally {
    delivering = false;
  }
}

export function resetTrackerLogSinkForTests(): void {
  sink = { warn: () => {}, error: () => {} };
  delivering = false;
}
