import { z } from 'zod';
import { domainErrorDtoSchema } from './domain-errors';
import { entityIdSchema } from './ids';
import { reasoningSettingsSchema } from './models';
import { modelRefSchema } from './threads';

/**
 * Run contracts (MODELO-DATOS.md §3 "Ejecuciones", §5; CONTRATOS-TECNICOS
 * §9/§13). A Run is one model execution over one thread: user message →
 * streamed assistant reply. R1 keeps the placement/usage/error shapes so
 * later stages (agents R2, tools R3) extend without migrations of payloads.
 */

export const RUN_STATUSES = [
  'queued',
  'streaming',
  'completed',
  'cancelled',
  'failed',
  'interrupted',
  'discarded',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const runStatusSchema = z.enum(RUN_STATUSES);

/** Statuses that are in flight when the app dies (→ interrupted, §5). */
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ['queued', 'streaming'];

export const INFERENCE_LOCATIONS = ['local-engine', 'cloud', 'remote-engine'] as const;
export type InferenceLocation = (typeof INFERENCE_LOCATIONS)[number];

/** RunPlacement (CONTRATOS §13), R1 subset: model inference only. */
export const runPlacementSchema = z.object({
  runtime: z.object({
    location: z.enum(['local', 'remote-server']),
  }),
  inference: z.object({
    kind: z.literal('model'),
    location: z.enum(INFERENCE_LOCATIONS),
    providerId: z.string().min(1).max(64),
    modelId: z.string().min(1).max(200),
  }),
});
export type RunPlacement = z.infer<typeof runPlacementSchema>;

/**
 * What the current inference of a run is doing, as far as the host knows it. Tools, approvals,
 * compaction and cancellation have their own events.
 */
export const runActivitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('generating') }),
  z.object({ kind: z.literal('continuing') }),
  z.object({
    kind: z.literal('retry_wait'),
    attempt: z.number().int().positive(),
    maxRetries: z.number().int().positive(),
    retryAt: z.string().datetime(),
    code: z.string().max(64),
    providerAsked: z.boolean(),
  }),
]);
export type RunActivity = z.infer<typeof runActivitySchema>;

/**
 * Usage metrics: `exact` marks provider-reported counts; `estimatedInputTokens`
 * carries the runtime heuristic when no exact count is available (R1-D10:
 * exact and estimated metrics clearly differentiated, never mixed).
 */
export const runUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  cachedInputTokens: z.number().int().nonnegative().nullable(),
  exact: z.boolean(),
  estimatedInputTokens: z.number().int().nonnegative().nullable(),
  /** Parts of the counts above, present only when the provider reports them. */
  cacheCreationInputTokens: z.number().int().nonnegative().optional(),
  reasoningOutputTokens: z.number().int().nonnegative().optional(),
  /** R3.1, present on runs with more than one inference: the counts above are their sum. */
  inferenceCount: z.number().int().positive().optional(),
  lastInputTokens: z.number().int().nonnegative().nullable().optional(),
  /** False when some inference reported no usage, so the sums fall short. */
  complete: z.boolean().optional(),
});
export type RunUsage = z.infer<typeof runUsageSchema>;

/** Why an interrupted run cannot be continued. */
export const RUN_RESUME_BLOCKS = ['side_effects', 'unreconciled', 'uncertain', 'superseded', 'scope_changed', 'storage_limit'] as const;
export type RunResumeBlock = (typeof RUN_RESUME_BLOCKS)[number];

export const runDtoSchema = z.object({
  id: entityIdSchema,
  threadId: entityIdSchema,
  triggerMessageId: entityIdSchema,
  modelRef: modelRefSchema,
  placement: runPlacementSchema,
  status: runStatusSchema,
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  error: domainErrorDtoSchema.nullable(),
  usage: runUsageSchema.nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  /** Set on an interrupted run that cannot be resumed without risking a repeated operation. */
  resumeBlocked: z.enum(RUN_RESUME_BLOCKS).optional(),
  /** Why an interrupted or failed run stopped, and what it was about. */
  stopReason: z.string().max(64).optional(),
  stopDetail: z.string().max(200).optional(),
  /** The reasoning setting this run's requests use (MOD-01); absent = provider default. */
  reasoningSettings: reasoningSettingsSchema.optional(),
});
export type RunDTO = z.infer<typeof runDtoSchema>;

/**
 * `text` may be empty when the message carries attachments the provider and
 * format admit (0.0.8 E2); `attachmentIds` reference staged attachments of
 * this thread, validated again by the Core Host against the stored metadata.
 */
export const chatSendParamsSchema = z
  .object({
    threadId: entityIdSchema,
    text: z.string().max(20_000),
    modelRef: modelRefSchema,
    attachmentIds: z.array(entityIdSchema).max(8).optional(),
    /** The reasoning setting this run's requests use (MOD-01); absent = provider default. */
    reasoningSettings: reasoningSettingsSchema.optional(),
  })
  .strict()
  .refine((value) => value.text.trim() !== '' || (value.attachmentIds?.length ?? 0) > 0, {
    message: 'a message needs text or attachments',
  });

export const chatSendResultSchema = z.object({
  threadId: entityIdSchema,
  runId: entityIdSchema,
  userMessageId: entityIdSchema,
});
export type ChatSendResult = z.infer<typeof chatSendResultSchema>;

export const runCancelParamsSchema = z.object({ runId: entityIdSchema }).strict();
/** `withdraw` takes the request back: the message that asked for the floor is no longer waiting. */
export const runYieldParamsSchema = z.object({ runId: entityIdSchema, withdraw: z.boolean().optional() }).strict();
export const runCancelResultSchema = z.object({
  runId: entityIdSchema,
  status: runStatusSchema,
  /** Cancellation was requested and an operation is still finishing. */
  cancelling: z.boolean().optional(),
});

/** `modelRef`: continue with another model, chosen by the user; absent: the one the run started with. */
export const runResumeParamsSchema = z
  .object({
    runId: entityIdSchema,
    modelRef: modelRefSchema.optional(),
    /** Reasoning setting the resumed run keeps (MOD-01); absent = the run's own. */
    reasoningSettings: reasoningSettingsSchema.optional(),
  })
  .strict();
export const runResumeResultSchema = z.object({ runId: entityIdSchema, status: runStatusSchema });

export const runDiscardParamsSchema = z.object({ runId: entityIdSchema }).strict();

/**
 * Run discovery (R1 block 6): the UI needs to find runs by thread/status —
 * above all `interrupted` runs after a crash, to offer resume/discard
 * (MODELO-DATOS §5). Newest-first ordering; `discarded` rows are returned
 * only when explicitly requested by status.
 */
export const runsListParamsSchema = z
  .object({
    threadId: entityIdSchema.optional(),
    status: runStatusSchema.optional(),
    limit: z.number().int().positive().max(200).optional(),
  })
  .strict();

export const runsListResultSchema = z.object({ runs: z.array(runDtoSchema) });
export type RunsListResult = z.infer<typeof runsListResultSchema>;