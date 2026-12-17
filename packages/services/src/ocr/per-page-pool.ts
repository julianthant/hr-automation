import fs from "node:fs/promises";
import { log } from "@hr-automation/tracker/log";
import { parseJsonLoose } from "./env-keys.js";
import {
  type ModelSpec,
  type VisionProviderId,
  providerConfig,
  resolveModelChain,
  visionProviderConfigs,
} from "./provider-limits.js";
import { OcrHttpError } from "./rate-limit-headers.js";

export interface OcrCallOutcome {
  json: unknown;
  promptTokens?: number;
}

export interface OcrCallContext {
  page?: number;
  keyId?: string;
  tier?: number;
  attempt?: number;
  retryReason?: string;
}

export interface PoolKey {
  id: string;
  providerId: VisionProviderId;
  keyIndex: number;
  rotationKey: string;
  models: ModelSpec[];
  priority: number;
  callOcr(
    imagePath: string,
    prompt: string,
    model: string,
    signal?: AbortSignal,
    ctx?: OcrCallContext,
  ): Promise<OcrCallOutcome>;
}

function readKeys(prefix: string, max = 8): string[] {
  const out: string[] = [];
  const first = (process.env[prefix] ?? "").trim();
  if (first) out.push(first);
  for (let i = 2; i <= max; i++) {
    const v = (process.env[`${prefix}${i}`] ?? "").trim();
    if (v) out.push(v);
  }
  return out;
}

function toRecordList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json == null) return [];
  return [json];
}

export function summarizeOcrRecordCount(json: unknown): string {
  const n = toRecordList(json).length;
  return `${n} record${n === 1 ? "" : "s"}`;
}

const RECORD_DETAIL_LINES = 6;

export function describeOcrRecords(json: unknown): string[] {
  const records = toRecordList(json);
  const shown = records.slice(0, RECORD_DETAIL_LINES).map(describeOcrRecord);
  const extra = records.length - RECORD_DETAIL_LINES;
  if (extra > 0) shown.push(`+${extra} more record${extra === 1 ? "" : "s"}`);
  return shown;
}

function nestedString(obj: unknown, key: string): string | null {
  if (!obj || typeof obj !== "object") return null;
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function lastSegment(path: string[]): string {
  return path[path.length - 1];
}

function readPath(rec: Record<string, unknown>, path: string[]): unknown {
  let cur: unknown = rec;
  for (const seg of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function pathPresent(rec: Record<string, unknown>, path: string[]): boolean {
  let cur: unknown = rec;
  for (let i = 0; i < path.length - 1; i++) {
    if (!cur || typeof cur !== "object") return false;
    cur = (cur as Record<string, unknown>)[path[i]];
  }
  return Boolean(cur) && typeof cur === "object" && lastSegment(path) in (cur as object);
}

function stringArray(rec: Record<string, unknown>, key: string): string[] {
  const v = rec[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

interface FieldProbe {
  label: string;
  path: string[];
}

const I9_SECTION1_PROBES: readonly FieldProbe[] = [
  { label: "ssn", path: ["ssn"] },
  { label: "dob", path: ["dateOfBirth"] },
];

const I9_SHEET_PROBES: readonly FieldProbe[] = [
  { label: "name", path: ["lastName"] },
  { label: "ssn", path: ["ssn"] },
  { label: "hired", path: ["hireDate"] },
];

const GENERAL_PROBES: readonly FieldProbe[] = [
  { label: "eid", path: ["employeeId"] },
  { label: "eid", path: ["employee", "employeeId"] },
  { label: "signed", path: ["employeeSigned"] },
  { label: "official", path: ["officerSigned"] },
  { label: "contact", path: ["emergencyContact", "name"] },
  { label: "phone", path: ["emergencyContact", "phone"] },
  { label: "addr", path: ["emergencyContact", "address"] },
];

function probesForKind(kind: string | null): readonly FieldProbe[] {
  if (kind === "i9 §1") return I9_SECTION1_PROBES;
  if (kind === "i9 §2" || kind === "i9 ssn") return I9_SHEET_PROBES;
  return GENERAL_PROBES;
}

function markField(
  rec: Record<string, unknown>,
  probe: FieldProbe,
  illegible: string[],
  missing: string[],
): string | null {
  const key = lastSegment(probe.path);
  const flaggedIllegible = illegible.includes(key);
  if (!pathPresent(rec, probe.path) && !flaggedIllegible) return null;
  const v = readPath(rec, probe.path);
  if (typeof v === "boolean") return `${probe.label} ${v ? "✓" : "✗"}`;
  const filled =
    (typeof v === "string" && v.trim() !== "") ||
    (typeof v === "number" && Number.isFinite(v)) ||
    (v !== null && typeof v === "object" && Object.keys(v).length > 0);
  if (filled) return `${probe.label} ✓`;
  if (flaggedIllegible) return `${probe.label} ✗ illegible`;
  if (missing.includes(key)) return `${probe.label} ∅ blank`;
  return `${probe.label} —`;
}

function describeRecordKind(r: Record<string, unknown>): string | null {
  const kind = typeof r.formKind === "string" && r.formKind.trim() ? r.formKind.trim() : null;
  if (kind === "i9 section 1" || kind === "i9") return "i9 §1";
  if (kind === "i9 section 2") return "i9 §2";
  if (nestedString(r, "section2Name")) return "i9 §2";
  return kind;
}

function i9Name(r: Record<string, unknown>): string | null {
  const last = nestedString(r, "lastName");
  const first = nestedString(r, "firstName");
  const mi = nestedString(r, "middleInitial");
  if (!last && !first) return null;
  const given = [first, mi].filter(Boolean).join(" ");
  if (last && given) return `${last}, ${given}`;
  return last ?? given;
}

function describeOcrRecord(rec: unknown): string {
  if (!rec || typeof rec !== "object") return "—";
  const r = rec as Record<string, unknown>;
  const illegible = stringArray(r, "illegible");
  const missing = stringArray(r, "originallyMissing");

  const name =
    i9Name(r) ||
    nestedString(r, "printedName") ||
    nestedString(r.employee, "name") ||
    nestedString(r, "section2Name") ||
    nestedString(r.emergencyContact, "name") ||
    nestedString(r, "employeeId") ||
    nestedString(r.employee, "employeeId") ||
    "—";

  const kind = describeRecordKind(r);
  const probes = probesForKind(kind);
  const marks = probes
    .map((p) => markField(r, p, illegible, missing))
    .filter((m): m is string => m !== null);
  const probed = new Set(probes.map((p) => lastSegment(p.path)));
  const otherIllegible = illegible.filter((f) => !probed.has(f));

  const parts = [kind, name, ...marks];
  if (otherIllegible.length > 0) parts.push(`illegible: ${otherIllegible.join(", ")}`);
  return parts.filter(Boolean).join(" · ");
}

function describeCall(model: string, ctx: OcrCallContext | undefined, withRetry = false): string {
  const parts: string[] = [];
  if (ctx?.page != null) parts.push(`page ${ctx.page}`);
  if (ctx?.keyId) parts.push(ctx.keyId);
  parts.push(ctx?.tier != null ? `${model} (tier ${ctx.tier})` : model);
  if (withRetry && ctx?.attempt != null && ctx.attempt > 1) {
    parts.push(ctx.retryReason ? `try ${ctx.attempt} (${ctx.retryReason})` : `try ${ctx.attempt}`);
  }
  return parts.join(" · ");
}

function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)}MB` : `${Math.round(n / 1024)}KB`;
}

function logOcrCallStart(
  provider: VisionProviderId,
  model: string,
  ctx: OcrCallContext | undefined,
  promptChars: number,
  imageBytes: number,
): void {
  log.step(
    `[ocr/${provider}] ${describeCall(model, ctx, true)} · prompt ${promptChars}c · img ${formatBytes(imageBytes)}`,
  );
}

function logOcrCallDone(
  provider: VisionProviderId,
  model: string,
  ctx: OcrCallContext | undefined,
  json: unknown,
  elapsedMs: number,
  promptTokens: number | undefined,
): void {
  const meta = [`${(elapsedMs / 1000).toFixed(1)}s`];
  if (promptTokens != null) meta.push(`${promptTokens} tok`);
  log.success(
    `[ocr/${provider}] ${describeCall(model, ctx)} · ${meta.join(" · ")} · ${summarizeOcrRecordCount(json)}`,
  );
  for (const line of describeOcrRecords(json)) log.success(`[ocr/${provider}] └ ${line}`);
}

function parseOcrResponse(provider: VisionProviderId, model: string, text: string): unknown {
  try {
    return parseJsonLoose(text);
  } catch (err) {
    log.warn(
      `[ocr/${provider}] ${model} returned unparseable output (${text.length}c): ${text.slice(0, 200).replace(/\n/g, " ")}`,
    );
    throw err;
  }
}

async function callGemini(
  apiKey: string,
  imagePath: string,
  prompt: string,
  model: string,
  signal?: AbortSignal,
  ctx?: OcrCallContext,
): Promise<OcrCallOutcome> {
  const png = await fs.readFile(imagePath, { signal });
  logOcrCallStart("gemini", model, ctx, prompt.length, png.length);
  const startedAt = Date.now();
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          { parts: [{ text: prompt }, { inline_data: { mime_type: "image/png", data: png.toString("base64") } }] },
        ],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    },
  );
  const bodyText = await resp.text();
  if (!resp.ok) throw new OcrHttpError("gemini", resp.status, resp.headers, bodyText);
  const data = JSON.parse(bodyText) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number };
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  const json = parseOcrResponse("gemini", model, text);
  const promptTokens = data.usageMetadata?.promptTokenCount;
  logOcrCallDone("gemini", model, ctx, json, Date.now() - startedAt, promptTokens);
  return { json, promptTokens };
}

async function callOpenAICompatVision(args: {
  provider: VisionProviderId;
  endpoint: string;
  apiKey: string;
  model: string;
  imagePath: string;
  prompt: string;
  jsonMode: boolean;
  signal?: AbortSignal;
  ctx?: OcrCallContext;
}): Promise<OcrCallOutcome> {
  const png = await fs.readFile(args.imagePath, { signal: args.signal });
  logOcrCallStart(args.provider, args.model, args.ctx, args.prompt.length, png.length);
  const startedAt = Date.now();
  const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
  const body: Record<string, unknown> = {
    model: args.model,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: args.prompt },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    temperature: 0,
  };
  if (args.jsonMode) body.response_format = { type: "json_object" };
  const resp = await fetch(args.endpoint, {
    method: "POST",
    signal: args.signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.apiKey}` },
    body: JSON.stringify(body),
  });
  const raw = await resp.text();
  if (!resp.ok) throw new OcrHttpError(args.provider, resp.status, resp.headers, raw);
  const data = JSON.parse(raw) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  const json = parseOcrResponse(args.provider, args.model, text);
  const promptTokens = data.usage?.prompt_tokens;
  logOcrCallDone(args.provider, args.model, args.ctx, json, Date.now() - startedAt, promptTokens);
  return { json, promptTokens };
}

export function buildVisionPool(): PoolKey[] {
  const pool: PoolKey[] = [];

  for (const cfg of visionProviderConfigs()) {
    const keys = readKeys(cfg.keyEnvPrefix);
    if (keys.length === 0) continue;
    const models = resolveModelChain(cfg);
    keys.forEach((key, i) => {
      const idx = i + 1;
      pool.push({
        id: `${cfg.id}-${idx}`,
        providerId: cfg.id,
        keyIndex: idx,
        rotationKey: key,
        models,
        priority: cfg.priority,
        callOcr: (imagePath, prompt, model, signal, ctx) =>
          cfg.id === "gemini"
            ? callGemini(key, imagePath, prompt, model, signal, ctx)
            : callOpenAICompatVision({
                provider: cfg.id,
                endpoint: cfg.endpoint!,
                apiKey: key,
                model,
                imagePath,
                prompt,
                jsonMode: cfg.jsonMode,
                signal,
                ctx,
              }),
      });
    });
  }

  return pool;
}

export function defaultModelChain(provider: VisionProviderId): ModelSpec[] {
  const cfg = providerConfig(provider);
  return cfg ? resolveModelChain(cfg) : [];
}

export function summarizePool(pool: PoolKey[]): string {
  const grouped = Object.groupBy(pool, (k) => k.providerId);
  const parts = Object.entries(grouped).map(([p, keys]) => `${p}=${keys.length}`);
  return parts.length > 0 ? parts.join(" ") : "(empty)";
}
