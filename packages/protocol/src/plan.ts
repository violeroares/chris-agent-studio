import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * The agent's work plans (E11.1). A conversation keeps several; only one is active. Only the agent
 * moves them; the user sees them whole.
 */
export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'skipped'] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** Statuses that need a reason saying why. */
export const REASON_STATUSES: readonly TaskStatus[] = ['blocked', 'failed', 'skipped'];

export const PLAN_STATES = ['active', 'closed', 'superseded', 'abandoned'] as const;
export const planStateSchema = z.enum(PLAN_STATES);
export type PlanState = z.infer<typeof planStateSchema>;

export const PLAN_LIMITS = {
  plans: 50,
  tasks: 60,
  title: 200,
  text: 300,
  dependencies: 10,
  evidence: 5,
  changes: 25,
  events: 500,
} as const;

const title = z.string().trim().min(1).max(PLAN_LIMITS.title);
const text = z.string().trim().min(1).max(PLAN_LIMITS.text);
const key = z.string().regex(/^t[1-9]\d{0,3}$/, 'expected a task key such as t3');
/** A task key, or a `ref` given earlier in the same call. */
const taskRef = z.string().min(1).max(40);
const after = z.array(taskRef).max(PLAN_LIMITS.dependencies);

export const PLAN_CREATE_TOOL = 'plan.create';
export const PLAN_UPDATE_TOOL = 'plan.update';
export const PLAN_GET_TOOL = 'plan.get';
export const PLAN_TOOLS: readonly string[] = [PLAN_CREATE_TOOL, PLAN_UPDATE_TOOL, PLAN_GET_TOOL];

const newTask = z.object({ ref: taskRef.optional(), title, parent: taskRef.optional(), after: after.optional() }).strict();

export const planCreateInputSchema = z
  .object({
    /** Number of the active plan this one replaces; 0 when there is none. */
    replaces: z.number().int().nonnegative(),
    title,
    tasks: z.array(newTask).min(1).max(PLAN_LIMITS.tasks),
  })
  .strict();
export type PlanCreateInput = z.infer<typeof planCreateInputSchema>;

export const planUpdateInputSchema = z
  .object({
    plan: z.number().int().positive(),
    /** Version last seen; a different one changes nothing. */
    v: z.number().int().positive(),
    changes: z
      .array(
        z
          .object({
            task: key,
            status: taskStatusSchema.optional(),
            title: title.optional(),
            reason: text.optional(),
            before: key.optional(),
            after: after.optional(),
            evidence: text.optional(),
          })
          .strict(),
      )
      .max(PLAN_LIMITS.changes)
      .optional(),
    add: z.array(newTask.extend({ before: key.optional() }).strict()).max(PLAN_LIMITS.changes).optional(),
    remove: z.array(key).max(PLAN_LIMITS.changes).optional(),
    close: z.enum(['completed', 'abandoned']).optional(),
  })
  .strict();
export type PlanUpdateInput = z.infer<typeof planUpdateInputSchema>;

export const planGetInputSchema = z
  .object({ plan: z.number().int().positive().optional(), history: z.boolean().optional() })
  .strict();
export type PlanGetInput = z.infer<typeof planGetInputSchema>;

// ---------------------------------------------------------------- what the window shows

export const planTaskDtoSchema = z.object({
  key: z.string(),
  parent: z.string().nullable(),
  title: z.string(),
  status: taskStatusSchema,
  reason: z.string().nullable(),
  after: z.array(z.string()),
  /** What the agent said it did; never a verification. */
  declared: z.array(z.string()),
  /** Tools it ran while the task was in progress, as the app recorded them. */
  observed: z.array(z.object({ tool: z.string(), ok: z.number().int().nonnegative(), failed: z.number().int().nonnegative() })),
  origin: z.enum(['initial', 'added']).optional(),
});
export type PlanTaskDTO = z.infer<typeof planTaskDtoSchema>;

export const planDtoSchema = z.object({
  id: entityIdSchema,
  threadId: entityIdSchema,
  number: z.number().int().positive(),
  title: z.string(),
  state: planStateSchema,
  version: z.number().int().positive(),
  /** Where in the conversation it was created. */
  anchor: z.object({ runId: entityIdSchema.nullable(), textOffset: z.number().int().nonnegative().nullable() }),
  lastRunId: entityIdSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  /** In order: each parent followed by its subtasks. Removed tasks are not included. */
  tasks: z.array(planTaskDtoSchema),
});
export type PlanDTO = z.infer<typeof planDtoSchema>;

export interface PlanProgress {
  readonly done: number;
  readonly total: number;
  readonly skipped: number;
  readonly failed: number;
  readonly percent: number;
}

/**
 * Rounded down: 100 only when everything is done, subtasks included. With all the main tasks done
 * over an unfinished subtask, every task is counted instead, on both sides.
 */
function percentOf(tasks: readonly { readonly status: TaskStatus }[], mainTotal: number, mainDone: number): number {
  if (mainTotal === 0) return 0;
  const completed = tasks.filter((task) => task.status === 'completed').length;
  const everyTask = mainDone === mainTotal && completed < tasks.length;
  return Math.floor(everyTask ? (completed * 100) / tasks.length : (mainDone * 100) / mainTotal);
}

/** Over main tasks only; skipped and failed count in the total and never as done (H-04). */
export function planProgress(tasks: readonly { readonly parent: string | null; readonly status: TaskStatus }[]): PlanProgress {
  const main = tasks.filter((task) => task.parent === null);
  const count = (status: TaskStatus) => main.filter((task) => task.status === status).length;
  const done = count('completed');
  return {
    done,
    total: main.length,
    skipped: count('skipped'),
    failed: count('failed'),
    percent: percentOf(tasks, main.length, done),
  };
}

/** Sent after a plan changed. A window keeps the highest version it has seen. */
export const planUpdatedPayloadSchema = z.object({ threadId: entityIdSchema, plan: planDtoSchema });
export type PlanUpdatedPayload = z.infer<typeof planUpdatedPayloadSchema>;

export const PLAN_LIST_METHOD = 'plan.list';
export const planListParamsSchema = z.object({ threadId: entityIdSchema }).strict();
export const planListResultSchema = z.object({ plans: z.array(planDtoSchema) });
export type PlanListResult = z.infer<typeof planListResultSchema>;
