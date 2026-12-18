import { runIdFragment } from "@hr-automation/domain/queue-trace-id";

export function withRootTracePrefixRuntimeOption<TInput>(
  input: TInput,
  rootTracePrefix: string | undefined,
): TInput {
  if (!rootTracePrefix || !input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }
  const current = (input as Record<string, unknown>).__runtimeOptions;
  return {
    ...(input as Record<string, unknown>),
    __runtimeOptions: {
      ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}),
      rootTracePrefix,
    },
  } as TInput;
}

export function withMemberShapeRuntimeOption<TInput>(
  input: TInput,
  rowShape: "operation-member" | undefined,
): TInput {
  if (!rowShape || !input || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }
  const current = (input as Record<string, unknown>).__runtimeOptions;
  return {
    ...(input as Record<string, unknown>),
    __runtimeOptions: {
      ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}),
      rowShape,
    },
  } as TInput;
}

export function composeFanOutMemberTraceId(
  rootTracePrefix: string | undefined,
  childRunId: string,
): string | undefined {
  return rootTracePrefix ? `${rootTracePrefix}-${runIdFragment(childRunId)}` : undefined;
}
