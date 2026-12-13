import { z } from 'zod';
import { entityIdSchema } from './ids';

/** The agent's own work plan for a conversation (V2.5 E11). Only the agent moves a task. */
export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'blocked'] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const planTaskSchema = z.object({ title: z.string().min(1).max(200), status: taskStatusSchema }).strict();
export type PlanTask = z.infer<typeof planTaskSchema>;
export const planTasksSchema = z.array(planTaskSchema).max(40);

/** Name of the tool the model uses; it needs no permission: it only writes the plan. */
export const PLAN_TOOL = 'plan.update';
export const planToolInputSchema = z.object({ tasks: planTasksSchema.optional() }).strict();

export const PLAN_GET_METHOD = 'plan.get';
export const planGetParamsSchema = z.object({ threadId: entityIdSchema }).strict();
export const planGetResultSchema = z.object({ tasks: planTasksSchema });
export type PlanGetResult = z.infer<typeof planGetResultSchema>;
