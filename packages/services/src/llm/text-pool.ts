import {
  type ModelSpec,
  type VisionProviderId,
  providerConfig,
  resolveModelChain,
  visionProviderConfigs,
} from "../ocr/provider-limits.js";
import { OcrHttpError } from "../ocr/rate-limit-headers.js";

export type LlmProviderId = VisionProviderId;

export interface TextCallOutcome {
  text: string;
  promptTokens?: number;
}

export interface TextPoolKey {
  id: string;
  providerId: LlmProviderId;
  keyIndex: number;
  rotationKey: string;
  models: ModelSpec[];
  priority: number;
  callText(prompt: string, model: string, opts: { json: boolean }): Promise<TextCallOutcome>;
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

async function callGeminiText(
  apiKey: string,
  prompt: string,
  model: string,
  json: boolean,
): Promise<TextCallOutcome> {
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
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
  return { text, promptTokens: data.usageMetadata?.promptTokenCount };
}

async function callOpenAICompatText(args: {
  provider: LlmProviderId;
  endpoint: string;
  apiKey: string;
  model: string;
  prompt: string;
  json: boolean;
}): Promise<TextCallOutcome> {
  const body: Record<string, unknown> = {
    model: args.model,
    messages: [{ role: "user", content: args.prompt }],
    temperature: 0,
  };
  if (args.json) body.response_format = { type: "json_object" };
  const resp = await fetch(args.endpoint, {
    method: "POST",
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
  return { text, promptTokens: data.usage?.prompt_tokens };
}

export function buildTextPool(): TextPoolKey[] {
  const pool: TextPoolKey[] = [];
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
        callText: (prompt, model, opts) =>
          cfg.id === "gemini"
            ? callGeminiText(key, prompt, model, opts.json)
            : callOpenAICompatText({
                provider: cfg.id,
                endpoint: cfg.endpoint!,
                apiKey: key,
                model,
                prompt,
                json: opts.json && cfg.jsonMode,
              }),
      });
    });
  }
  return pool;
}

export function defaultModelChain(provider: LlmProviderId): ModelSpec[] {
  const cfg = providerConfig(provider);
  return cfg ? resolveModelChain(cfg) : [];
}

export function summarizeTextPool(pool: TextPoolKey[]): string {
  const grouped = Object.groupBy(pool, (k) => k.providerId);
  const parts = Object.entries(grouped).map(([p, keys]) => `${p}=${keys.length}`);
  return parts.length > 0 ? parts.join(" ") : "(empty)";
}
