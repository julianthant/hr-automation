import { z } from "zod";
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import type { OperatorSubjectKind } from "@hr-automation/domain/operator-subject";
import type { Ctx, RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";

export type ScenarioBeat =
  | { kind: "markStep"; name: string }
  | { kind: "skipStep"; name: string }
  | {
      kind: "step";
      name: string;
      hold?: boolean;
      signalWaitMs?: number;
      throw?: Error;
      updateData?: Record<string, unknown>;
    }
  | { kind: "updateData"; data: Record<string, unknown> };

export interface ScriptHooks {
  onStepReached?: (stepName: string) => void;
  holdAt?: (stepName: string) => Promise<void>;
}

export type CustomScenarioHandler<TData, TSteps extends readonly string[]> =
  (args: {
    ctx: Ctx<TSteps, TData>;
    input: TData;
    hooks: ScriptHooks;
  }) => Promise<void>;

export function cloneWithScript<TData, TSteps extends readonly string[]>(
  workflow: RegisteredWorkflow<TData, TSteps>,
  beats: ScenarioBeat[],
  hooks: ScriptHooks = {},
  customHandler?: CustomScenarioHandler<TData, TSteps>,
): RegisteredWorkflow<TData, TSteps> {
  return {
    ...workflow,
    config: {
      ...workflow.config,
      handler: async (ctx, input) => {
        if (customHandler) {
          await customHandler({
            ctx: ctx as Ctx<TSteps, TData>,
            input,
            hooks,
          });
          return;
        }
        await runBeats(ctx as Ctx<readonly string[], unknown>, beats, hooks);
      },
    },
  };
}

export async function runBeats(
  ctx: Ctx<readonly string[], unknown>,
  beats: ScenarioBeat[],
  hooks: ScriptHooks = {},
): Promise<void> {
  for (const beat of beats) {
    if (beat.kind === "markStep") {
      ctx.markStep(beat.name);
      hooks.onStepReached?.(beat.name);
    } else if (beat.kind === "skipStep") {
      ctx.skipStep(beat.name);
      hooks.onStepReached?.(beat.name);
    } else if (beat.kind === "step") {
      await ctx.step(beat.name, async () => {
        hooks.onStepReached?.(beat.name);
        if (beat.updateData) {
          ctx.updateData(beat.updateData);
        }
        if (beat.hold) await hooks.holdAt?.(beat.name);
        if (typeof beat.signalWaitMs === "number") {
          await waitWithSignal(beat.signalWaitMs, ctx.signal);
        }
        if (beat.throw) throw beat.throw;
      });
    } else {
      ctx.updateData(beat.data);
    }
  }
}

export function waitWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

export interface GateCoordinator {
  hold(runId: string, stage: string, signal: AbortSignal): Promise<void>;
  release(runId: string, stage: string): void;
  shouldHold(workflow: string, runId: string, stage: string): boolean;
}

export function createGateCoordinator(): GateCoordinator & {
  holdAll(workflow: string, stage: string): void;
} {
  const resolvers = new Map<string, () => void>();
  const holdAllStages = new Set<string>();

  const key = (runId: string, stage: string): string => `${runId} ${stage}`;
  const wfKey = (workflow: string, stage: string): string => `${workflow} ${stage}`;

  const shouldHold = (workflow: string, _runId: string, stage: string): boolean =>
    holdAllStages.has(wfKey(workflow, stage));

  const hold = (runId: string, stage: string, signal: AbortSignal): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error("cancelled before hold"));
        return;
      }
      resolvers.set(key(runId, stage), resolve);
      signal.addEventListener(
        "abort",
        () => {
          resolvers.delete(key(runId, stage));
          reject(new Error(`cancelled during hold(${stage})`));
        },
        { once: true },
      );
    });

  const release = (runId: string, stage: string): void => {
    const resolve = resolvers.get(key(runId, stage));
    if (resolve) {
      resolvers.delete(key(runId, stage));
      resolve();
    }
  };

  const holdAll = (workflow: string, stage: string): void => {
    holdAllStages.add(wfKey(workflow, stage));
  };

  return { hold, release, shouldHold, holdAll };
}

export interface GatedWorkflowSpec {
  name: string;
  code?: string;
  stages: readonly string[];
  gatedStages?: readonly string[];
  archetype?: "single" | "operation";
  inputSubject?: "name" | "eid" | "email" | "kualiId" | "pdf" | "selector";
  runtimePolicy?: WorkflowRuntimePolicy;
  label?: string;
  initialData?: (input: GatedInput) => Record<string, string | undefined>;
  getId?: (d: Record<string, string>) => string;
  getName?: (d: Record<string, string>) => string;
  deriveItemId?: (input: GatedInput) => string;
  operatorSubject?: (input: GatedInput) => { kind: OperatorSubjectKind; label: string };
}

export const GatedInputSchema = z
  .object({ id: z.string(), name: z.string().optional() })
  .passthrough();

export type GatedInput = z.infer<typeof GatedInputSchema>;

export function makeGatedWorkflow(
  spec: GatedWorkflowSpec,
  coordinator: GateCoordinator,
): RegisteredWorkflow<GatedInput, readonly string[]> {
  const gated = new Set(spec.gatedStages ?? [spec.stages[spec.stages.length - 1]!]);
  return defineWorkflow({
    name: spec.name,
    ...(spec.code ? { code: spec.code } : {}),
    label: spec.label ?? spec.name,
    schema: GatedInputSchema,
    steps: [...spec.stages],
    systems: [],
    authSteps: false,
    archetype: spec.archetype ?? "single",
    inputSubject: spec.inputSubject ?? "name",
    runtimePolicy: spec.runtimePolicy ?? DEFAULT_WORKFLOW_RUNTIME_POLICY,
    ...(spec.initialData
      ? {
          initialData: (input: GatedInput) => {
            const out: Record<string, string> = {};
            for (const [k, v] of Object.entries(spec.initialData!(input))) {
              if (v !== undefined) out[k] = v;
            }
            return out;
          },
        }
      : {}),
    getId: spec.getId ?? ((d: Record<string, string>) => d.id ?? ""),
    getName: spec.getName ?? ((d: Record<string, string>) => d.name ?? ""),
    deriveItemId: spec.deriveItemId ?? ((input) => input.id),
    operatorSubject:
      spec.operatorSubject ?? ((input) => ({ kind: "person", label: input.name ?? input.id })),
    handler: async (ctx) => {
      for (const stage of spec.stages) {
        await ctx.step(stage, async () => {
          if (gated.has(stage) && coordinator.shouldHold(spec.name, ctx.runId, stage)) {
            await coordinator.hold(ctx.runId, stage, ctx.signal);
          }
        });
      }
    },
  }) as unknown as RegisteredWorkflow<GatedInput, readonly string[]>;
}
