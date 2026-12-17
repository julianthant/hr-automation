import type { DelegateRenderAs } from "./kernel/types.js"

export function withOperationMemberRuntimeOptions<TInput>(input: TInput, renderAs?: DelegateRenderAs): TInput {
  if (renderAs !== "operation" || !input || typeof input !== "object" || Array.isArray(input)) {
    return input
  }
  const current = (input as Record<string, unknown>).__runtimeOptions
  return {
    ...(input as Record<string, unknown>),
    __runtimeOptions: {
      ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}),
      rowShape: "operation-member",
    },
  } as TInput
}

export function withRootRuntimeOptions<TInput>(
  input: TInput,
  opts: { rootCode?: string; rootTracePrefix?: string },
): TInput {
  const { rootCode, rootTracePrefix } = opts
  if ((!rootCode && !rootTracePrefix) || !input || typeof input !== "object" || Array.isArray(input)) {
    return input
  }
  const current = (input as Record<string, unknown>).__runtimeOptions
  return {
    ...(input as Record<string, unknown>),
    __runtimeOptions: {
      ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}),
      ...(rootCode ? { rootCode } : {}),
      ...(rootTracePrefix ? { rootTracePrefix } : {}),
    },
  } as TInput
}
