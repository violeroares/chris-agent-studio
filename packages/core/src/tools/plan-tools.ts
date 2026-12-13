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
    'Start the work plan of this conversation. "replaces" is the number of the active plan to set aside, 0 if there is none. A task may be a subtask ("parent") or wait for others ("after"), named by "ref".',
    planCreateInputSchema,
    (service, context, input) => service.create(context, input),
  ),
  planTool(
    PLAN_UPDATE_TOOL,
    'Change the plan as work goes on: task status, title, order, dependencies or evidence, new or removed tasks, or close it. "v" is the version you last saw. Blocked, failed, skipped and reopened tasks need a "reason".',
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

/** Fixed text: nothing that changes between requests goes in the instructions. */
export const PLAN_INSTRUCTIONS = [
  'Use a work plan (plan__create) for work with several stages: changes across files or components, audits and research, work that needs implementation and then validation, or work likely to span several runs. Do not plan for simple questions or direct answers.',
  'Mark a task in_progress before starting it, and update it as soon as it is done, blocked or failed, not only at the end. Add tasks you discover. Never mark as completed what you did not do.',
  'After an interruption or a summary, read the plan before continuing and do not add tasks that already exist.',
].join('\n');

/** What was wrong with the arguments, in words a model can act on. */
export function invalidArguments(error: z.ZodError): string {
  const issues = error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`);
  return `Invalid arguments. ${issues.join('; ')}.`;
}
