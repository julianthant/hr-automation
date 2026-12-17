export type RowArchetype =

  | "single"

  | "preview"

  | "operation"

  | "operation-member";

export type WorkflowArchetype =

  | "single"

  | "preview"

  | "operation";

const LABELS: Record<RowArchetype, string> = {
  "single": "Single",
  "preview": "Preview",
  "operation": "Operation",
  "operation-member": "Operation member",
};

export type MemberRowShape = "operation-member";

export function isMemberRowShape(v: unknown): v is MemberRowShape {
  return v === "operation-member";
}

export function archetypeRowTypeLabel(archetype: RowArchetype): string {
  return LABELS[archetype];
}

interface ResolveEntry {
  parentRunId?: string;
  data?: Record<string, unknown> | null;
}

export interface DelegationRoleEntry {
  data?: Record<string, unknown> | null;
}

function normalizeLegacyRowArchetype(stamped: unknown): RowArchetype | undefined {
  if (stamped === "batch") return "operation";
  if (stamped === "batch-member") return "operation-member";
  return undefined;
}

export function resolveRowArchetype(entry: ResolveEntry): RowArchetype {
  const stamped = entry.data?.archetype;
  if (stamped === undefined || stamped === null) {
    return "single";
  }
  const legacy = normalizeLegacyRowArchetype(stamped);
  if (legacy) return legacy;
  if (typeof stamped === "string" && isRowArchetype(stamped)) return stamped;
  throw new Error(
    `resolveRowArchetype: data.archetype is set but not a valid RowArchetype — bug. ` +
      `Got ${JSON.stringify(stamped)} on parentRunId=${entry.parentRunId ?? "<none>"}.`,
  );
}

export function isRowArchetype(v: string): v is RowArchetype {
  return (
    v === "single" ||
    v === "preview" ||
    v === "operation" ||
    v === "operation-member"
  );
}

export function hasDelegationRole(entry: DelegationRoleEntry, role: "dispatch"): boolean {
  return entry.data?.delegationRole === role;
}

export type ArchetypeResolver<TInput> = (input: TInput) => WorkflowArchetype;
export type WorkflowArchetypeOrResolver<TInput> =
  | WorkflowArchetype
  | ArchetypeResolver<TInput>;

const VALID_WORKFLOW_ARCHETYPES = new Set<string>([
  "single",
  "preview",
  "operation",
]);

function isWorkflowArchetype(v: unknown): v is WorkflowArchetype {
  return typeof v === "string" && VALID_WORKFLOW_ARCHETYPES.has(v);
}

export function resolveArchetypeFromValue<TInput>(
  archetype: WorkflowArchetypeOrResolver<TInput>,
  input: TInput,
  workflowName: string,
): WorkflowArchetype {
  if (typeof archetype === "function") {
    const result = archetype(input);
    if (!isWorkflowArchetype(result)) {
      throw new Error(
        `resolveArchetype: workflow '${workflowName}' archetype resolver returned ${JSON.stringify(result)}, ` +
        `which is not a valid WorkflowArchetype (expected one of: single, preview, operation).`,
      );
    }
    return result;
  }
  if (!isWorkflowArchetype(archetype)) {
    throw new Error(
        `resolveArchetype: workflow '${workflowName}' has invalid literal archetype ${JSON.stringify(archetype)} ` +
        `(expected one of: single, preview, operation).`,
    );
  }
  return archetype;
}

export function resolveArchetype<TInput>(
  config: { name: string; archetype?: WorkflowArchetypeOrResolver<TInput> },
  input: TInput,
): WorkflowArchetype {
  if (config.archetype === undefined) {
    throw new Error(
      `resolveArchetype: workflow '${config.name}' has no archetype declared; ` +
        `defineWorkflow should have substituted a default before this point.`,
    );
  }
  return resolveArchetypeFromValue(config.archetype, input, config.name);
}

export function deriveRowArchetype(
  workflowArchetype: WorkflowArchetype,
  _parentRunId?: string,
  opts?: { member?: boolean; memberShape?: MemberRowShape },
): RowArchetype {
  if (opts?.memberShape) return opts.memberShape;
  if (opts?.member) return "operation-member";
  if (workflowArchetype === "preview") return "preview";
  if (workflowArchetype === "operation") return "operation";
  return "single";
}
