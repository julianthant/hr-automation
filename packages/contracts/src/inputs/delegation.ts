import { z } from "zod";

export const PARENT_SUBJECT_FRAGMENT = {
  parentSubject: z.string().min(1).optional(),
} as const;

export const PARENT_RUN_ID_FRAGMENT = {
  parentRunId: z.string().min(1).optional(),
} as const;

export const TASK_GROUP_ID_FRAGMENT = {
  taskGroupId: z.string().min(1).optional(),
} as const;

export const DELEGATION_CONTEXT_FRAGMENT = {
  ...PARENT_SUBJECT_FRAGMENT,
  ...PARENT_RUN_ID_FRAGMENT,
  ...TASK_GROUP_ID_FRAGMENT,
} as const;
