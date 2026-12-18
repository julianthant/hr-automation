import { MAX_PARALLEL_WORKERS } from "@hr-automation/contracts/run-options";

export interface StepPreset {
  id: string;
  label: string;
  skipSteps: string[];
  description?: string;
}

export const FULL_PRESET_ID = "full";

export const AUTO_WORKERS = "auto";

export const MAX_WORKERS = MAX_PARALLEL_WORKERS;

export type WorkerChoice =
  | typeof AUTO_WORKERS
  | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8";

function choiceToNum(choice: WorkerChoice): number {
  return choice === AUTO_WORKERS ? 0 : Number(choice);
}

function numToChoice(n: number): WorkerChoice {
  if (n <= 0) return AUTO_WORKERS;
  return String(Math.min(n, MAX_WORKERS)) as WorkerChoice;
}

export function decWorkerChoice(choice: WorkerChoice): WorkerChoice {
  return numToChoice(choiceToNum(choice) - 1);
}

export function incWorkerChoice(choice: WorkerChoice): WorkerChoice {
  return numToChoice(choiceToNum(choice) + 1);
}

export function canDecWorkerChoice(choice: WorkerChoice): boolean {
  return choiceToNum(choice) > 0;
}

export function canIncWorkerChoice(choice: WorkerChoice): boolean {
  return choiceToNum(choice) < MAX_WORKERS;
}

export function isAutoWorkers(choice: WorkerChoice): boolean {
  return choice === AUTO_WORKERS;
}

export function workerChoiceToParam(choice: WorkerChoice): number | undefined {
  return choice === AUTO_WORKERS ? undefined : Number(choice);
}

export function workerChoiceLabel(choice: WorkerChoice): string {
  return choice === AUTO_WORKERS ? "Auto" : choice;
}

export function workerChoiceValueText(choice: WorkerChoice): string {
  if (choice === AUTO_WORKERS) return "Auto — reuse a worker, start one if needed";
  return `${choice} worker${choice === "1" ? "" : "s"}`;
}
