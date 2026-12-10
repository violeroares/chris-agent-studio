import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Run-step records (MODELO-DATOS.md §3 "run_steps", §5). A Run may produce
 * one or more ordered steps; R1 uses them to keep an auditable trace of the
 * model call (accumulated partial text/reasoning, R1-D6) and, later stages,
 * tool calls and context plans. Steps never cross the IPC boundary in R1
 * (they are internal to the Core Host runtime + persistence), but they are
 * typed here because the payload is produced in @cas/core and stored by
 * @cas/persistence (architecture rule: data crossing packages has a Zod
 * schema in @cas/protocol).
 */

export const RUN_STEP_KINDS = ['model_call', 'tool_call', 'context_plan', 'error'] as const;
export type RunStepKind = (typeof RUN_STEP_KINDS)[number];
export const runStepKindSchema = z.enum(RUN_STEP_KINDS);

export const RUN_STEP_STATUSES = ['running', 'completed', 'failed', 'cancelled'] as const;
export type RunStepStatus = (typeof RUN_STEP_STATUSES)[number];
export const runStepStatusSchema = z.enum(RUN_STEP_STATUSES);

/**
 * Payload is intentionally loose: `text`/`reasoning` hold the accumulated
 * partial output during streaming (throttled writes, R1-D6); `detail` carries
 * kind-specific structured data (e.g. an error DTO for `error` steps).
 */
export const runStepPayloadSchema = z
  .object({
    text: z.string().nullable().optional(),
    reasoning: z.string().nullable().optional(),
    detail: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type RunStepPayload = z.infer<typeof runStepPayloadSchema>;

export const runStepDtoSchema = z.object({
  id: entityIdSchema,
  runId: entityIdSchema,
  seq: z.number().int().nonnegative(),
  kind: runStepKindSchema,
  payload: runStepPayloadSchema,
  status: runStepStatusSchema,
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
});
export type RunStepDTO = z.infer<typeof runStepDtoSchema>;