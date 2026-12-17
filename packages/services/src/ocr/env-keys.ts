import { ApiError, GoogleGenAI } from "@google/genai";
import { log } from "@hr-automation/tracker/log";

const GEMINI_KEY_BASE = "GEMINI_API_KEY";
const GEMINI_MAX_INDEX = 8;

export function readGeminiKeys(): string[] {
  const keys: string[] = [];
  for (let i = 1; i <= GEMINI_MAX_INDEX; i++) {
    const name = i === 1 ? GEMINI_KEY_BASE : `${GEMINI_KEY_BASE}${i}`;
    const v = process.env[name]?.trim();
    if (v) keys.push(v);
  }
  return keys;
}

export async function callGeminiJsonText(
  keys: string[],
  prompt: string,
  logTag: string,
): Promise<string | null> {
  let lastError: unknown;
  for (const key of keys) {
    try {
      return await callGeminiJsonTextWithKey(key, prompt);
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      const isAuthError =
        (err instanceof ApiError && err.status === 401) ||
        /401|unauthor|invalid\s*api\s*key/i.test(message);
      if (isAuthError) {
        log.warn(`${logTag}: auth error on Gemini key — ${message}`);
        break;
      }
    }
  }
  log.warn(`${logTag} failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  return null;
}

export async function callGeminiJsonTextWithKey(
  key: string,
  prompt: string,
): Promise<string> {
  const genai = new GoogleGenAI({ apiKey: key });
  const raw = await genai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ text: prompt }],
    config: { responseMimeType: "application/json" },
  });
  const text = raw.text;
  if (text === undefined) {
    throw new Error(
      `Gemini returned no text part (finishReason=${raw.candidates?.[0]?.finishReason ?? "unknown"})`,
    );
  }
  return text;
}

export function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  for (const candidate of jsonCandidates(trimmed)) {
    try { return JSON.parse(candidate); } catch { continue }
  }
  throw new Error(`OCR provider returned non-JSON: ${trimmed.slice(0, 200)}`);
}

function* jsonCandidates(trimmed: string) {
  yield trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) yield fenced[1];
  const objMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objMatch) yield objMatch[0];
  const arrMatch = trimmed.match(/\[[\s\S]*\]/);
  if (arrMatch) yield arrMatch[0];
}
