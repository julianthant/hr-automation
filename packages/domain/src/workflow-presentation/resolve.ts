import type {
  NamingConfig,
  NamingPartSubtitle,
  NamingPartTitle,
  WorkflowPresentationConfig,
} from "./types.js";
import { formatTraceIdRunLabel } from "../queue-trace-id.js";
import { resolveSubtitle, resolveTitle } from "./schemes.js";

export function defaultPresentationFromMetadata(args: {
  inputSubject?: string;
  archetype: string;
}): WorkflowPresentationConfig {
  const kind = subjectToKind(args.inputSubject);
  let title: NamingPartTitle;
  let subtitle: NamingPartSubtitle;
  if (kind === "file") {
    title = { scheme: "pdf-filename" };
    subtitle = { scheme: "trace-only" };
  } else if (kind === "catalog") {
    title = { scheme: "catalog-label" };
    subtitle = { scheme: "trace-only" };
  } else {
    title = { scheme: "person-name" };
    subtitle = { scheme: "eid-else-trace" };
  }
  const naming: NamingConfig = { title, subtitle, trace: { scheme: "code-time-runid" } };
  return { naming };
}

function subjectToKind(inputSubject?: string): "person" | "file" | "catalog" {
  switch (inputSubject) {
    case "pdf":
      return "file";
    case "selector":
      return "catalog";
    default:
      return "person";
  }
}

export function resolveNaming(
  vars: Record<string, string>,
  naming: NamingConfig,
  opts: { preferTraceIdSubtitle?: boolean } = {},
): { title: string; subtitle?: string } {
  const titlePart = naming.title ?? { scheme: "person-name" as const };
  const subtitlePart = naming.subtitle ?? { scheme: "eid-else-trace" as const };
  const title = resolveTitle(vars, titlePart);
  let subtitle: string;
  if (opts.preferTraceIdSubtitle && subtitlePart.scheme === "eid-else-trace") {
    const trace = formatTraceIdRunLabel(
      (vars.traceId ?? vars.__traceId ?? "").trim(),
      parseRunOrdinalVar(vars.runOrdinal),
    );
    subtitle = trace || resolveSubtitle(vars, subtitlePart);
  } else {
    subtitle = resolveSubtitle(vars, subtitlePart);
  }
  return { title, subtitle: subtitle || undefined };
}

function parseRunOrdinalVar(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export function mergePresentation(
  base: WorkflowPresentationConfig,
  override?: WorkflowPresentationConfig,
): WorkflowPresentationConfig {
  if (!override) return base;
  const merged: WorkflowPresentationConfig = { ...base };
  if (override.naming) {
    merged.naming = {
      title: override.naming.title ?? base.naming?.title ?? { scheme: "person-name" },
      subtitle: override.naming.subtitle ?? base.naming?.subtitle ?? { scheme: "eid-else-trace" },
      trace: override.naming.trace ?? base.naming?.trace,
    };
  }
  if (override.steps) merged.steps = override.steps;
  if (override.delegation) merged.delegation = { ...base.delegation, ...override.delegation };
  return merged;
}
