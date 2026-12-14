import { z } from 'zod';
import { entityIdSchema } from './ids';
import { transcriptScopeSchema } from './transcript';
import { modelRefSchema } from './threads';

/**
 * Context Manager data contracts (CONTRATOS-TECNICOS §7, CONTEXTO-Y-MEMORIA).
 * The original history is never modified: a compaction only changes what is
 * sent to the model, and it records the range of messages it covers.
 */
const summaryList = z.array(z.string()).default([]);

export const compactionSummarySchema = z.object({
  schemaVersion: z.literal(1),
  narrative: z.string(),
  goals: summaryList,
  decisions: summaryList,
  constraints: summaryList,
  facts: summaryList,
  files: summaryList,
  pendingTasks: summaryList,
  openQuestions: summaryList,
});
export type CompactionSummary = z.infer<typeof compactionSummarySchema>;

export const compactionDtoSchema = z.object({
  id: entityIdSchema,
  threadId: entityIdSchema,
  coversFromMessageId: entityIdSchema,
  coversToMessageId: entityIdSchema,
  summary: compactionSummarySchema,
  modelRef: modelRefSchema,
  tokensBefore: z.number().int().nonnegative(),
  tokensAfter: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  supersededBy: entityIdSchema.nullable(),
  /** Set when the cut falls inside a run: its entries up to `coversToEntrySeq` are summarized. */
  coversRunId: entityIdSchema.nullable().optional(),
  coversToEntrySeq: z.number().int().nonnegative().nullable().optional(),
  /** Set when the summary was built from tool results: the scope it may be used in. */
  scope: transcriptScopeSchema.nullable().optional(),
});
export type CompactionDTO = z.infer<typeof compactionDtoSchema>;

export const CONTEXT_SECTION_KINDS = ['instructions', 'tools', 'memory', 'summary', 'history'] as const;
export type ContextSectionKind = (typeof CONTEXT_SECTION_KINDS)[number];

export const contextPlanDtoSchema = z.object({
  /** null = the model does not declare its window. */
  contextWindow: z.number().int().positive().nullable(),
  estimatedInputTokens: z.number().int().nonnegative(),
  reservedOutputTokens: z.number().int().positive().nullable(),
  availableInputTokens: z.number().int().nonnegative().nullable(),
  estimateKind: z.enum(['exact', 'heuristic']),
  /**
   * The global estimate with the calibrated factor, before the provider's
   * counted floor is applied: `C` in the invariant `0 ≤ S ≤ C ≤ T`, where `S`
   * is what the sections sum to and `T` is `estimatedInputTokens`. The gaps
   * `C − S` (framing, rounding, calibration) and `T − C` (what the provider
   * counted beyond the estimate) are shown as separate estimated rows.
   * Absent in a DTO produced before this field; a present 0 is a real figure
   * (an empty request). Never a measurement of the provider.
   */
  calibratedTokens: z.number().int().nonnegative().optional(),
  sections: z.array(
    z.object({ kind: z.enum(CONTEXT_SECTION_KINDS), tokens: z.number().int().nonnegative() }),
  ),
  compactionId: entityIdSchema.nullable(),
  needsCompaction: z.boolean(),
  /** Automatic compaction starts when input + output reservation pass this share of the window (ADR-048); null = no local threshold. */
  compactionThresholdPercent: z.number().int().min(1).max(100).nullable().default(null),
  /** Input tokens above which the engine compacts, the output reservation already taken off. */
  compactionThresholdTokens: z.number().int().nonnegative().nullable().optional(),
  /** Room the engine keeps free of both input and reply. */
  safetyMarginTokens: z.number().int().nonnegative().nullable().optional(),
  /** When the compaction in force was created. */
  lastCompactionAt: z.string().datetime().nullable().default(null),
  /**
   * Older content kept out of the request (ADR-074): it depended on access no longer granted, or
   * what it depended on was never recorded. Only the reasons: never the content.
   */
  excluded: z.object({ access: z.boolean(), unknown: z.boolean() }).default({ access: false, unknown: false }),
});
export type ContextPlanDTO = z.infer<typeof contextPlanDtoSchema>;

export const contextGetParamsSchema = z
  .object({ threadId: entityIdSchema, modelRef: modelRefSchema })
  .strict();
export const contextCompactParamsSchema = contextGetParamsSchema;
export const compactionsListParamsSchema = z.object({ threadId: entityIdSchema }).strict();

/**
 * What the provider reported for the answers of a conversation, added up.
 * Counts the answers (runs), not the summaries a compaction asks for; null
 * when no answer reported anything. `exact` is false as soon as one figure is
 * an estimate. No cost: there is no price data.
 */
export const threadUsageSchema = z.object({
  runs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  cacheReadTokens: z.number().int().positive().optional(),
  cacheWriteTokens: z.number().int().positive().optional(),
  exact: z.boolean(),
  /** False when some inference reported nothing, so the sums fall short of what was spent. */
  complete: z.boolean(),
});
export type ThreadUsageDTO = z.infer<typeof threadUsageSchema>;

export const contextGetResultSchema = z.object({
  plan: contextPlanDtoSchema,
  usage: threadUsageSchema,
  /** How many times this conversation has been compacted. */
  compactionCount: z.number().int().nonnegative().optional(),
});
export const contextCancelCompactParamsSchema = z.object({ threadId: entityIdSchema }).strict();

/** null = there was nothing old enough to compact. */
export const contextCompactResultSchema = z.object({ compaction: compactionDtoSchema.nullable() });
export const compactionsListResultSchema = z.object({ compactions: z.array(compactionDtoSchema) });
