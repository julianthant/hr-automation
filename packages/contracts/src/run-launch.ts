import { z } from "zod/v4";

const BrowserModeSchema = z.enum(["headed", "headless"]);
export type BrowserMode = z.infer<typeof BrowserModeSchema>;

export const RunTargetSchema = z.strictObject({
  workflow: z.string().regex(/^[a-z0-9-]+$/),
  id: z.string().min(1),
  runId: z.string().min(1),
});
export type RunTarget = z.infer<typeof RunTargetSchema>;

export const RunDraftSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("new"),
    workflow: RunTargetSchema.shape.workflow,
    text: z.string().trim().min(1),
    mode: z.string().optional(),
    crmCheck: z.boolean().optional(),
    dryRun: z.boolean(),
    priority: z.boolean(),
    browserMode: BrowserModeSchema.optional(),
    preset: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal("rerun"),
    source: RunTargetSchema,
    version: z.string().min(1),
    preset: z.string().min(1),
    priority: z.boolean(),
    browserMode: BrowserModeSchema.optional(),
  }),
]);
export type RunDraft = z.infer<typeof RunDraftSchema>;

const RunSourceSchema = z.strictObject({
  version: z.string().min(1),
  status: z.string(),
  dryRun: z.boolean(),
  preset: z.string(),
  configurable: z.boolean(),
  browserMode: BrowserModeSchema,
  outcomes: z.record(z.string(), z.string()),
  values: z.array(z.strictObject({ label: z.string(), value: z.string() })),
});
export type RunSource = z.infer<typeof RunSourceSchema>;

const RunPlanSchema = z.strictObject({
  token: z.uuid(),
  count: z.number().int().positive(),
  omitted: z.array(z.string()),
  confirmRepeat: z.boolean(),
});
export type RunPlan = z.infer<typeof RunPlanSchema>;

const results = {
  source: RunSourceSchema,
  plan: RunPlanSchema,
  start: z.strictObject({ accepted: z.literal(true) }),
};
export type RunResults = { [K in keyof typeof results]: z.infer<typeof results[K]> };
type RunResponse<T> = { ok: true; result: T; error?: never } | { ok: false; error: string };

export function parseRunResponse<K extends keyof RunResults>(path: K, value: unknown): RunResponse<RunResults[K]> {
  const parsed = z.discriminatedUnion("ok", [
    z.strictObject({ ok: z.literal(true), result: results[path] }),
    z.strictObject({ ok: z.literal(false), error: z.string() }),
  ]).safeParse(value);
  if (!parsed.success) throw new Error("Could not verify the server response.");
  return parsed.data as RunResponse<RunResults[K]>;
}
