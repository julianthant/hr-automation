import { KeyRotation } from "./rotation.js";
import { GeminiProvider } from "./providers/gemini.js";
import { readGeminiKeys } from "./env-keys.js";
import { classifyOcrError } from "./error-classification.js";
import { DEFAULT_CACHE_DIR } from "@hr-automation/tracker/paths";
import { numEnv } from "@hr-automation/platform/env";
import { errorMessage } from "@hr-automation/domain/errors";
import {
  OcrAllKeysExhaustedError,
  OcrProviderError,
  OcrValidationError,
  type OcrProvider,
  type OcrRequest,
  type OcrResult,
} from "./types.js";

export type { OcrRequest, OcrResult, OcrProvider };
export { OcrAllKeysExhaustedError, OcrValidationError, OcrProviderError };

let _cacheDir: string | undefined;
let _provider: OcrProvider | undefined;

export function __setCacheDirForTests(dir: string | undefined): void {
  _cacheDir = dir;
}
export function __setProviderForTests(provider: OcrProvider | undefined): void {
  _provider = provider;
}

function getCacheDir(): string {
  return _cacheDir ?? DEFAULT_CACHE_DIR;
}

function getProvider(): OcrProvider {
  return _provider ?? new GeminiProvider();
}

const MAX_VALIDATION_RETRIES = numEnv("OCR_MAX_VALIDATION_RETRIES", 1, { integer: true, min: 0 });

function markProviderError(rotation: KeyRotation, key: ReturnType<KeyRotation["pickNext"]>, err: unknown) {
  switch (classifyOcrError(err)) {
    case "rate-limit":
      rotation.markRateLimited(key, Date.now() + 60_000);
      return;
    case "quota-exhausted":
      rotation.markQuotaExhausted(key, nextUtcMidnight());
      return;
    case "auth":
      rotation.markDead(key);
      return;
    case "transient":
      rotation.markRateLimited(key, Date.now() + 5_000);
      return;
    case "permanent":
      if (err instanceof OcrProviderError) {
        rotation.markRateLimited(key, Date.now() + 30_000);
        return;
      }
  }
  rotation.flush();
  throw err;
}

function withValidationHint<T>(req: OcrRequest<T>, validationHint?: string) {
  return validationHint
    ? {
        ...req,
        prompt:
          (req.prompt ?? "") +
          `\n\nNOTE: Previous attempt failed schema validation: ${validationHint}`,
      }
    : req;
}

export async function ocrDocument<T>(req: OcrRequest<T>): Promise<OcrResult<T>> {
  const cacheDir = getCacheDir();

  const provider = getProvider();
  const keys = provider.id === "gemini" ? readGeminiKeys() : [];
  if (keys.length === 0) {
    throw new Error(`ocrDocument: no API keys configured for provider "${provider.id}". Set GEMINI_API_KEY for whole-PDF OCR.`);
  }
  const rotation = new KeyRotation(provider.id, keys, cacheDir);

  let lastError: unknown;
  let totalAttempts = 0;
  let validationRetries = 0;
  let validationHint: string | undefined;

  const maxLoops = keys.length * (MAX_VALIDATION_RETRIES + 1);

  while (totalAttempts < maxLoops) {
    let key;
    try {
      key = rotation.pickNext();
    } catch (err) {
      rotation.flush();
      throw err;
    }
    totalAttempts += 1;

    try {
      const raw = await provider.call(withValidationHint(req, validationHint), key);
      const validated = req.schema.safeParse(raw.data);
      if (!validated.success) {
        if (validationRetries < MAX_VALIDATION_RETRIES) {
          validationRetries += 1;
          validationHint = JSON.stringify(validated.error.issues.slice(0, 3));
          continue;
        }
        rotation.flush();
        throw new OcrValidationError(
          `Schema validation failed after ${validationRetries + 1} attempts`,
          { issues: validated.error.issues.map(i => ({ path: i.path as (string | number)[], message: i.message })) },
        );
      }
      const result: OcrResult<T> = { ...raw, data: validated.data, attempts: totalAttempts, cached: false };
      rotation.markSuccess();
      rotation.flush();
      return result;
    } catch (err) {
      lastError = err;
      markProviderError(rotation, key, err);
    }
  }

  rotation.flush();
  if (lastError) throw lastError instanceof Error ? lastError : new Error(errorMessage(lastError));
  throw new OcrAllKeysExhaustedError(provider.id, keys.length);
}

function nextUtcMidnight(): number {
  const now = new Date();
  const tomorrow = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
  return tomorrow.getTime();
}

export { flattenForData } from "./tracker-data.js";
export { countVerified } from "./records-stats.js";
export {
  computeOcrVerification,
  patchOcrRecordFromActiveCheckOutcome,
  patchOcrRecordFromEidLookupOutcome,
  patchOcrRecordUnresolved,
  type OcrLookupKind,
} from "./eid-lookup-results.js";
export {
  subscribeToApproval,
  emitApproved,
  emitDiscarded,
  OcrDiscardedError,
  OcrApprovalCancelledError,
  OcrApprovalFailedError,
  type ApprovalKey,
  type ApprovedPayload,
  type SubscribeOpts,
} from "./approval-signal.js";
