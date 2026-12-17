import type { ZodType } from "zod/v4";

export interface OcrRequest<T> {
  pdfPath: string;
  schema: ZodType<T>;
  schemaName: string;
  examples?: Array<{ pdfPath?: string; output: T }>;
  pageRange?: { start: number; end: number };
  prompt?: string;
  bustCache?: boolean;
}

export interface OcrResult<T> {
  data: T;
  provider: string;
  attempts: number;
  cached: boolean;
}

export interface ProviderKey {
  index: number;
  value: string;
}

export interface OcrProvider {
  id: string;
  call<T>(req: OcrRequest<T>, key: ProviderKey): Promise<OcrResult<T>>;
}

export class OcrAllKeysExhaustedError extends Error {
  override name = "OcrAllKeysExhaustedError";
  constructor(public providerId: string, public keyCount: number) {
    super(`All ${keyCount} ${providerId} keys exhausted (rate-limited, quota-out, or dead).`);
  }
}

export interface ZodIssueLike {
  path: (string | number)[];
  message: string;
}

export class OcrValidationError extends Error {
  override name = "OcrValidationError";
  constructor(message: string, public zodResult: { issues: ZodIssueLike[] }) {
    super(message);
  }
}

export type ProviderErrorKind = "rate-limit" | "quota-exhausted" | "auth" | "transient" | "unknown";

export class OcrProviderError extends Error {
  override name = "OcrProviderError";
  constructor(message: string, public kind: ProviderErrorKind, public httpStatus?: number) {
    super(message);
  }
}
