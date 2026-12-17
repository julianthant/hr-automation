export type QueueRowKind = "person" | "file" | "catalog";

const VALID_QUEUE_ROW_KINDS = new Set<string>(["person", "file", "catalog"]);

export function isQueueRowKind(v: unknown): v is QueueRowKind {
  return typeof v === "string" && VALID_QUEUE_ROW_KINDS.has(v);
}

export type QueueRowKindResolver<TInput> = (input: TInput) => QueueRowKind;
export type QueueRowKindOrResolver<TInput> = QueueRowKind | QueueRowKindResolver<TInput>;

export function resolveQueueRowKindFromValue<TInput>(
  kind: QueueRowKindOrResolver<TInput>,
  input: TInput,
  workflowName: string,
): QueueRowKind {
  const result = typeof kind === "function" ? (kind)(input) : kind;
  if (!isQueueRowKind(result)) {
    throw new Error(
      `resolveQueueRowKind: workflow '${workflowName}' produced ${JSON.stringify(result)}, ` +
        `which is not a valid QueueRowKind (expected one of: person, file, catalog).`,
    );
  }
  return result;
}

export type InputSubject = "name" | "eid" | "email" | "kualiId" | "pdf" | "selector";

const SUBJECT_TO_KIND: Record<InputSubject, QueueRowKind> = {
  name: "person",
  eid: "person",
  email: "person",
  kualiId: "person",
  pdf: "file",
  selector: "catalog",
};

export function isInputSubject(v: unknown): v is InputSubject {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SUBJECT_TO_KIND, v);
}

export function subjectToQueueRowKind(subject: InputSubject): QueueRowKind {
  if (!isInputSubject(subject)) {
    throw new Error(
      `subjectToQueueRowKind: ${JSON.stringify(subject)} is not a valid InputSubject ` +
        `(expected one of: ${Object.keys(SUBJECT_TO_KIND).join(", ")}).`,
    );
  }
  return SUBJECT_TO_KIND[subject];
}

export type InputSubjectResolver<TInput> = (input: TInput) => InputSubject;
export type InputSubjectOrResolver<TInput> = InputSubject | InputSubjectResolver<TInput>;

export function queueRowKindFromInputSubject<TInput>(
  subject: InputSubjectOrResolver<TInput>,
): QueueRowKindOrResolver<TInput> {
  if (typeof subject === "function") {
    const resolver = subject;
    return (input: TInput) => subjectToQueueRowKind(resolver(input));
  }
  return subjectToQueueRowKind(subject);
}

interface KindEntry {
  data?: Record<string, unknown> | null;
}

export function resolveQueueRowKind(entry: KindEntry): QueueRowKind | undefined {
  const stamped = entry.data?.queueRowKind;
  if (stamped === undefined || stamped === null || stamped === "") return undefined;
  if (isQueueRowKind(stamped)) return stamped;
  throw new Error(
    `resolveQueueRowKind: data.queueRowKind is set but not a valid QueueRowKind — bug. ` +
      `Got ${JSON.stringify(stamped)}.`,
  );
}
