export type VisionProviderId = "gemini" | "groq" | "mistral" | "sambanova" | "openrouter";

export interface ModelLimit {
  rpm: number;
  tpm: number;
  rpd: number;
  imgTokens: number;
}

export interface ModelSpec {
  id: string;
  limit: ModelLimit;
  tier: 1 | 2;
  trust: "benchmarked" | "unbenchmarked";
}

export interface ProviderConfig {
  id: VisionProviderId;
  priority: number;
  endpoint?: string;
  jsonMode: boolean;
  keyEnvPrefix: string;
  modelsEnvVar: string;
  models: ModelSpec[];
}

const GEMINI_FLASH_RPD = 250;
const GEMINI_LITE_RPD = 1000;
const GEMINI_TPM = 250_000;

const GEMINI_MODELS: ModelSpec[] = [
  { id: "gemini-2.5-flash", limit: { rpm: 10, tpm: GEMINI_TPM, rpd: GEMINI_FLASH_RPD, imgTokens: 1100 }, tier: 2, trust: "benchmarked" },
  { id: "gemini-3-flash-preview", limit: { rpm: 10, tpm: GEMINI_TPM, rpd: GEMINI_FLASH_RPD, imgTokens: 1125 }, tier: 1, trust: "benchmarked" },
  { id: "gemini-2.5-flash-lite", limit: { rpm: 15, tpm: GEMINI_TPM, rpd: GEMINI_LITE_RPD, imgTokens: 300 }, tier: 2, trust: "unbenchmarked" },
  { id: "gemini-3.1-flash-lite", limit: { rpm: 15, tpm: GEMINI_TPM, rpd: GEMINI_LITE_RPD, imgTokens: 1125 }, tier: 2, trust: "unbenchmarked" },
  { id: "gemini-3.5-flash", limit: { rpm: 10, tpm: GEMINI_TPM, rpd: GEMINI_FLASH_RPD, imgTokens: 1125 }, tier: 1, trust: "benchmarked" },
];

const GROQ_MODELS: ModelSpec[] = [
  { id: "meta-llama/llama-4-scout-17b-16e-instruct", limit: { rpm: 30, tpm: 30_000, rpd: 1000, imgTokens: 2400 }, tier: 2, trust: "unbenchmarked" },
];

const MISTRAL_MODELS: ModelSpec[] = [
  { id: "mistral-medium-latest", limit: { rpm: 30, tpm: 500_000, rpd: 2000, imgTokens: 1618 }, tier: 2, trust: "benchmarked" },
  { id: "ministral-8b-latest", limit: { rpm: 30, tpm: 500_000, rpd: 2000, imgTokens: 1618 }, tier: 2, trust: "unbenchmarked" },
  { id: "mistral-small-latest", limit: { rpm: 30, tpm: 500_000, rpd: 2000, imgTokens: 1618 }, tier: 2, trust: "unbenchmarked" },
];

const SAMBANOVA_MODELS: ModelSpec[] = [
  { id: "Llama-4-Maverick-17B-128E-Instruct", limit: { rpm: 20, tpm: 200_000, rpd: 20, imgTokens: 2400 }, tier: 2, trust: "unbenchmarked" },
  { id: "gemma-4-31B-it", limit: { rpm: 20, tpm: 200_000, rpd: 20, imgTokens: 355 }, tier: 2, trust: "unbenchmarked" },
  { id: "gemma-3-12b-it", limit: { rpm: 20, tpm: 200_000, rpd: 20, imgTokens: 1100 }, tier: 2, trust: "unbenchmarked" },
];

const OPENROUTER_MODELS: ModelSpec[] = [
  { id: "google/gemma-4-31b-it:free", limit: { rpm: 20, tpm: 200_000, rpd: 50, imgTokens: 284 }, tier: 2, trust: "unbenchmarked" },
  { id: "google/gemma-4-26b-a4b-it:free", limit: { rpm: 20, tpm: 200_000, rpd: 50, imgTokens: 284 }, tier: 2, trust: "unbenchmarked" },
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", limit: { rpm: 20, tpm: 200_000, rpd: 50, imgTokens: 1214 }, tier: 2, trust: "unbenchmarked" },
];

const PROVIDERS: ProviderConfig[] = [
  {
    id: "gemini",
    priority: 1,
    jsonMode: true,
    keyEnvPrefix: "GEMINI_API_KEY",
    modelsEnvVar: "OCR_GEMINI_MODELS",
    models: GEMINI_MODELS,
  },
  {
    id: "groq",
    priority: 2,
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    jsonMode: false,
    keyEnvPrefix: "GROQ_API_KEY",
    modelsEnvVar: "OCR_GROQ_MODELS",
    models: GROQ_MODELS,
  },
  {
    id: "mistral",
    priority: 3,
    endpoint: "https://api.mistral.ai/v1/chat/completions",
    jsonMode: true,
    keyEnvPrefix: "MISTRAL_API_KEY",
    modelsEnvVar: "OCR_MISTRAL_MODELS",
    models: MISTRAL_MODELS,
  },
  {
    id: "openrouter",
    priority: 4,
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    jsonMode: false,
    keyEnvPrefix: "OPEN_ROUTER_API_KEY",
    modelsEnvVar: "OCR_OPENROUTER_MODELS",
    models: OPENROUTER_MODELS,
  },
  {
    id: "sambanova",
    priority: 5,
    endpoint: "https://api.sambanova.ai/v1/chat/completions",
    jsonMode: true,
    keyEnvPrefix: "SAMBANOVA_API_KEY",
    modelsEnvVar: "OCR_SAMBANOVA_MODELS",
    models: SAMBANOVA_MODELS,
  },
];

export const DEFAULT_IMG_TOKENS = 1500;

export function resolveModelChain(cfg: ProviderConfig): ModelSpec[] {
  const listVar = (process.env[cfg.modelsEnvVar] ?? "").trim();
  const legacySingle = (process.env[`OCR_${cfg.id.toUpperCase()}_MODEL`] ?? "").trim();

  const validate = (model: ModelSpec): ModelSpec => {
    if ((model.tier !== 1 && model.tier !== 2) ||
        (model.trust !== "benchmarked" && model.trust !== "unbenchmarked")) {
      throw new Error(`OCR model "${model.id}" must register an explicit limits tier and trust tier`);
    }
    if (model.tier === 1 && model.trust !== "benchmarked") {
      throw new Error(`OCR model "${model.id}" cannot use tier 1 until it is benchmarked against paper truth`);
    }
    return model;
  };

  if (!listVar && !legacySingle) return cfg.models.map(validate);

  const byId = new Map(cfg.models.map((m) => [m.id, m]));
  const ids = (listVar ? listVar.split(",") : [legacySingle])
    .map((s) => s.trim())
    .filter(Boolean);
  if (legacySingle && listVar && !ids.includes(legacySingle)) ids.unshift(legacySingle);

  return ids.map((id) => {
    const model = byId.get(id);
    if (!model) throw new Error(`Unknown OCR model "${id}" for provider "${cfg.id}"; register limits and trust tier first`);
    return validate(model);
  });
}

export function visionProviderConfigs(): ProviderConfig[] {
  return PROVIDERS;
}

export function providerConfig(id: VisionProviderId): ProviderConfig | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
