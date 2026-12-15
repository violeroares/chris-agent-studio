import {
  PLAN_CREATE_TOOL,
  PLAN_GET_TOOL,
  PLAN_UPDATE_TOOL,
  planCreateInputSchema,
  planGetInputSchema,
  planUpdateInputSchema,
} from '@cas/protocol';
import type { z } from 'zod';
import type { PlanContext, PlanResult, PlanService } from '../plan/plan-service';

/**
 * The plan tools (E11.1 §4.3). They only touch the app's own state: no folder, no permission, and
 * they grant none.
 */
export interface PlanTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType;
  /** Reads can be asked for again, so an old result may be left out of the context. */
  readonly read: boolean;
  run(service: PlanService, context: PlanContext, input: unknown): PlanResult;
}

function planTool<Input>(
  name: string,
  description: string,
  inputSchema: z.ZodType<Input>,
  run: (service: PlanService, context: PlanContext, input: Input) => PlanResult,
  read = false,
): PlanTool {
  return {
    name,
    description,
    inputSchema,
    read,
    run: (service, context, input) => run(service, context, input as Input),
  };
}

export const PLAN_TOOL_LIST: readonly PlanTool[] = [
  planTool(
    PLAN_CREATE_TOOL,
    'Start the work plan of this conversation. "replaces" is the number of the active plan to set aside, 0 if there is none. Each item of "tasks" has "title" and optionally "ref" (a name you choose), "parent" (the "ref" it is a subtask of) and "after" (refs it waits for); no other fields. Example: {"replaces":0,"title":"Report","tasks":[{"ref":"a","title":"Read the notes"},{"title":"Write the report","after":["a"]}]}',
    planCreateInputSchema,
    (service, context, input) => service.create(context, input),
  ),
  planTool(
    PLAN_UPDATE_TOOL,
    'Change the plan as work goes on. "plan" is its number and "v" the version you last saw. "changes" items have "task" (a key such as "t1") and any of "status" (pending, in_progress, completed, blocked, failed, skipped), "title", "reason", "evidence", "before", "after"; blocked, failed, skipped and reopened tasks need a "reason". "add" items have "title" and optionally "ref", "parent", "after", "before"; "remove" lists keys; "close" is "completed" or "abandoned". Example: {"plan":1,"v":1,"changes":[{"task":"t1","status":"completed","evidence":"read 3 files"},{"task":"t2","status":"in_progress"}]}',
    planUpdateInputSchema,
    (service, context, input) => service.update(context, input),
  ),
  planTool(
    PLAN_GET_TOOL,
    'Read the active plan, or another one by number; "history" adds what changed.',
    planGetInputSchema,
    (service, context, input) => service.get(context, input),
    true,
  ),
];

/** Limits the host checks on arrival; repeated in every request they only cost tokens. */
const HOST_CHECKED = new Set(['minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'minItems', 'maxItems', 'pattern']);

function lean(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(lean);
  if (typeof schema !== 'object' || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !HOST_CHECKED.has(key))
      // The keys under "properties" are names of fields, never keywords.
      .map(([key, value]) => [key, key === 'properties' ? Object.fromEntries(Object.entries(value as object).map(([name, inner]) => [name, lean(inner)])) : lean(value)]),
  );
}

/** A plan tool as it is offered: same fields, types and required ones, without the limits. */
export function leanSpec<Spec extends { readonly inputSchema: Record<string, unknown> }>(spec: Spec): Spec {
  return { ...spec, inputSchema: lean(spec.inputSchema) as Record<string, unknown> };
}

/** Fixed text: nothing that changes between requests goes in the instructions. */
export const PLAN_INSTRUCTIONS = [
  'Use a work plan (plan__create) for work with several stages: changes across files or components, audits and research, work that needs implementation and then validation, or work likely to span several runs. Do not plan for simple questions or direct answers.',
  'Mark a task in_progress before starting it, and update it as soon as it is done, blocked or failed, not only at the end. Send the update in the same reply as the calls of the next step. Add tasks you discover. Never mark as completed what you did not do.',
  'Use plan__update to record each real change of task status. List tasks in execution order, with inspection before implementation and checks after it.',
  'Before ending an answer, reconcile the active plan with the work actually delivered. If presenting the answer is itself a task, account for that task too. Leave unfinished tasks open.',
  'After an interruption or a summary, read the plan before continuing and do not add tasks that already exist.',
].join('\n');

/** What was wrong with the arguments, in words a model can act on. */
export function invalidArguments(error: z.ZodError, description?: string): string {
  const issues = error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`);
  return `Invalid arguments. ${issues.join('; ')}.${description === undefined ? '' : ` ${description}`}`;
}
