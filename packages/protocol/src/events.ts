import { replyBoundarySchema } from './threads';
import { z } from 'zod';
import { domainErrorDtoSchema } from './domain-errors';
import { entityIdSchema } from './ids';
import { appReadyPayloadSchema } from './methods';
import { runActivitySchema, runPlacementSchema, runStatusSchema, runUsageSchema } from './runs';
import { modelRefSchema } from './threads';
import { planUpdatedPayloadSchema } from './plan';
import { approvalDtoSchema, approvalResolvedPayloadSchema, delegationUpdatedPayloadSchema, toolCallDtoSchema } from './tools';

/**
 * Studio Protocol event topics and payload schemas (CONTRATOS-TECNICOS.md
 * §2/§9), adapted from the experimental core's `events.ts` (audit §6:
 * "adaptar al Studio Protocol, incluyendo secuencias y registro de errores
 * de listeners" — defect A-09). R1 subset: run lifecycle, thread updates
 * and the R0 `app.ready` event. tool_call/tool_result/approvals/engine/
 * task/compaction topics arrive with their stages.
 *
 * Sequence numbers (R1-D2): every event envelope may carry a `seq` that is
 * monotonically increasing per topic; clients detect gaps and resynchronize
 * with the corresponding snapshot method (e.g. messages.list).
 */

export const EVENT_TOPICS = [
  'app.ready',
  'run.created',
  'run.state',
  'run.delta',
  'run.progress',
  'run.retrying',
  'run.usage',
  'run.completed',
  'run.failed',
  'thread.updated',
  'compaction.state',
  'compaction.created',
  'tool.call',
  'approval.requested',
  'approval.resolved',
  'plan.updated',
  'delegation.updated',
] as const;
export type EventTopic = (typeof EVENT_TOPICS)[number];
export const eventTopicSchema = z.enum(EVENT_TOPICS);

export const runCreatedPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  modelRef: modelRefSchema,
  placement: runPlacementSchema,
  at: z.string().datetime(),
});
export type RunCreatedPayload = z.infer<typeof runCreatedPayloadSchema>;

export const runStatePayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  status: runStatusSchema,
  modelRef: modelRefSchema.optional(),
  at: z.string().datetime(),
  cancelling: z.boolean().optional(),
  stopReason: z.string().max(64).optional(),
});
export type RunStatePayload = z.infer<typeof runStatePayloadSchema>;

export const RUN_DELTA_PARTS = ['text', 'reasoning'] as const;
export type RunDeltaPart = (typeof RUN_DELTA_PARTS)[number];

export const runDeltaPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  part: z.enum(RUN_DELTA_PARTS),
  offset: z.number().int().nonnegative().optional(),
  boundary: replyBoundarySchema.optional(),
  settled: z.literal(true).optional(),
  text: z.string(),
});
export type RunDeltaPayload = z.infer<typeof runDeltaPayloadSchema>;

/** An inference has started: the run is generating, or going on from a reply that was cut off. */
export const runProgressPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  activity: runActivitySchema,
});
export type RunProgressPayload = z.infer<typeof runProgressPayloadSchema>;

/**
 * A failed inference is about to be tried again. What it had streamed is dropped: the live text
 * goes back to the offsets given here.
 */
export const runRetryingPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  /** The delay is the one the provider asked for (Retry-After), not the app's own backoff. */
  providerAsked: z.boolean().default(false),
  /** Retry number, from 1; the first attempt is not a retry. */
  attempt: z.number().int().positive(),
  maxRetries: z.number().int().positive(),
  delayMs: z.number().int().nonnegative(),
  code: z.string().max(64),
  textOffset: z.number().int().nonnegative(),
  reasoningOffset: z.number().int().nonnegative(),
  at: z.string().datetime(),
});
export type RunRetryingPayload = z.infer<typeof runRetryingPayloadSchema>;

export const runUsagePayloadSchema = z.object({
  runId: entityIdSchema,
  usage: runUsageSchema,
});
export type RunUsagePayload = z.infer<typeof runUsagePayloadSchema>;

export const runCompletedPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  status: z.enum(['completed', 'cancelled']),
  assistantMessageId: entityIdSchema.nullable(),
  usage: runUsageSchema.nullable(),
  durationMs: z.number().int().nonnegative(),
  /** Cancelled without confirmation that the running operation had ended. */
  unconfirmed: z.boolean().optional(),
});
export type RunCompletedPayload = z.infer<typeof runCompletedPayloadSchema>;

export const runFailedPayloadSchema = z.object({
  runId: entityIdSchema,
  threadId: entityIdSchema,
  error: domainErrorDtoSchema,
  persistenceUnconfirmed: z.literal(true).optional(),
});
export type RunFailedPayload = z.infer<typeof runFailedPayloadSchema>;

export const THREAD_UPDATED_REASONS = ['created', 'renamed', 'deleted', 'message', 'assigned'] as const;
export type ThreadUpdatedReason = (typeof THREAD_UPDATED_REASONS)[number];

export const threadUpdatedPayloadSchema = z.object({
  threadId: entityIdSchema,
  reason: z.enum(THREAD_UPDATED_REASONS),
  title: z.string().max(200).optional(),
  lastMessageAt: z.string().datetime().nullable().optional(),
});
export type ThreadUpdatedPayload = z.infer<typeof threadUpdatedPayloadSchema>;

export const compactionStatePayloadSchema = z.object({
  threadId: entityIdSchema,
  status: z.enum(['started', 'failed', 'finished']),
  /** Which request of the summary is being made, of how many. */
  part: z.number().int().positive().optional(),
  parts: z.number().int().positive().optional(),
});
export type CompactionStatePayload = z.infer<typeof compactionStatePayloadSchema>;

export const compactionCreatedPayloadSchema = z.object({
  compactionId: entityIdSchema,
  threadId: entityIdSchema,
  tokensBefore: z.number().int().nonnegative(),
  tokensAfter: z.number().int().nonnegative(),
});
export type CompactionCreatedPayload = z.infer<typeof compactionCreatedPayloadSchema>;

export const eventPayloadSchemas = {
  'app.ready': appReadyPayloadSchema,
  'run.created': runCreatedPayloadSchema,
  'run.state': runStatePayloadSchema,
  'run.delta': runDeltaPayloadSchema,
  'run.progress': runProgressPayloadSchema,
  'run.retrying': runRetryingPayloadSchema,
  'run.usage': runUsagePayloadSchema,
  'run.completed': runCompletedPayloadSchema,
  'run.failed': runFailedPayloadSchema,
  'thread.updated': threadUpdatedPayloadSchema,
  'compaction.state': compactionStatePayloadSchema,
  'compaction.created': compactionCreatedPayloadSchema,
  /** Snapshot of a tool call; every change republishes the whole DTO. */
  'tool.call': toolCallDtoSchema,
  'approval.requested': approvalDtoSchema,
  'approval.resolved': approvalResolvedPayloadSchema,
  'plan.updated': planUpdatedPayloadSchema,
  'delegation.updated': delegationUpdatedPayloadSchema,
} as const satisfies Record<EventTopic, z.ZodType>;

export type EventPayload<T extends EventTopic> = z.infer<(typeof eventPayloadSchemas)[T]>;
