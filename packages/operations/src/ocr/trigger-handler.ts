import { errorMessage } from "@hr-automation/domain/errors";

export interface OcrTriggerResponse<TBody> {
  kind: "completed" | "invalid" | "missing" | "conflict" | "expired";
  value: TBody;
}

export interface OcrTriggerHandlerSpec<TInput, TResult, TBody> {
  validate: (input: TInput) => string | null;
  override?: (input: TInput) => Promise<TResult> | undefined;
  run: (input: TInput) => Promise<TResult>;
  onSuccess: (result: TResult) => TBody;
  onError: (message: string) => TBody;
  mapError?: (err: unknown) => OcrTriggerResponse<TBody> | null;
  lock?: {
    key: (input: TInput) => string;
    isHeld: (key: string) => boolean;
    acquire: (key: string) => void;
    release: (key: string) => void;
    onLocked: () => OcrTriggerResponse<TBody>;
  };
}

export function buildOcrTriggerHandler<TInput, TResult, TBody>(
  spec: OcrTriggerHandlerSpec<TInput, TResult, TBody>,
): (input: TInput) => Promise<OcrTriggerResponse<TBody>> {
  return async (input: TInput): Promise<OcrTriggerResponse<TBody>> => {
    const validationError = spec.validate(input);
    if (validationError !== null) {
      return { kind: "invalid", value: spec.onError(validationError) };
    }

    const lockKey = spec.lock?.key(input);
    if (spec.lock && lockKey !== undefined) {
      if (spec.lock.isHeld(lockKey)) return spec.lock.onLocked();
      spec.lock.acquire(lockKey);
    }

    try {
      const overridden = spec.override?.(input);
      const result = overridden !== undefined ? await overridden : await spec.run(input);
      return { kind: "completed", value: spec.onSuccess(result) };
    } catch (err) {
      const mapped = spec.mapError?.(err);
      if (mapped) return mapped;
      return { kind: "invalid", value: spec.onError(errorMessage(err)) };
    } finally {
      if (spec.lock && lockKey !== undefined) spec.lock.release(lockKey);
    }
  };
}
