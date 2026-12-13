import { z } from 'zod';

/**
 * Transcript of a run (R3.1-DISENO §2): what the model produced and what the host answered, in the
 * order it happened. Kept so work done with tools survives the process. The visible messages stay
 * the conversation's history; entries only hold what a message cannot express.
 */
export const TRANSCRIPT_VERSION = 1;

/**
 * The only project and agent something may be sent back to. What a work plan holds stays with the
 * ones that wrote it, and so does whatever was answered from it; `null` is a real value here, "no
 * project" or "no agent", which `projectIds` cannot express.
 */
const withinSchema = z.array(z.object({ projectId: z.string().nullable(), agentId: z.string().nullable() }));
export type AccessOwner = z.infer<typeof withinSchema>[number];

const textPartSchema = z.object({ type: z.literal('text'), text: z.string() });
/** Stored for display only; it is never sent back to a model. */
const reasoningPartSchema = z.object({ type: z.literal('reasoning'), text: z.string() });
const toolCallPartSchema = z.object({
  type: z.literal('tool_call'),
  /** The provider's id, which may repeat between turns. */
  id: z.string().min(1).max(200),
  /** The `tool_calls` row: the call's real identity. */
  ref: z.string().min(1),
  name: z.string().min(1).max(64),
  arguments: z.string(),
});
const toolResultPartSchema = z.object({
  type: z.literal('tool_result'),
  ref: z.string().min(1),
  name: z.string().min(1).max(64),
  text: z.string(),
  isError: z.boolean(),
  /** Granted folder the result came from; it stops being sent if the grant goes away. */
  folderId: z.string().optional(),
  /** Tool group that obtained it; it stops being sent if the agent loses the group. */
  toolGroup: z.string().optional(),
  /** Further groups it depends on; it stops being sent if any is lost. */
  toolGroups: z.array(z.string()).optional(),
  /** When no single folder can be named: every folder the content may have come from. */
  folderIds: z.array(z.string()).optional(),
  /** A successful read that can be asked for again, so it may be left out of old history. */
  replayable: z.boolean().optional(),
  within: withinSchema.optional(),
});
/**
 * What had been obtained from folders and tool groups when the model produced a turn: its text and
 * arguments may repeat any of it. Never sent; a turn without it is treated as unknown.
 */
const accessPartSchema = z.object({
  type: z.literal('access'),
  folderIds: z.array(z.string()),
  toolGroups: z.array(z.string()),
  /** Projects whose memory was in front of the model: it stays with them. */
  projectIds: z.array(z.string()).optional(),
  within: withinSchema.optional(),
});

/**
 * The answer a run that used tools ended with, kept apart from what the model said between its
 * tools: only the former follows the conversation into another scope.
 */
const finalPartSchema = z.object({ type: z.literal('final'), text: z.string() });

/** Marks a turn whose reply reached the output limit: the request after it asks to go on. */
const truncatedPartSchema = z.object({ type: z.literal('truncated') });

const KNOWN_PARTS = ['text', 'reasoning', 'tool_call', 'tool_result', 'access', 'final', 'truncated'];
/**
 * A part this version does not know (for instance, provider protocol data added later) is kept
 * exactly as stored and never sent.
 */
const unknownPartSchema = z
  .object({ type: z.string().refine((type) => !KNOWN_PARTS.includes(type)) })
  .passthrough();

export const transcriptPartSchema = z.union([
  textPartSchema,
  reasoningPartSchema,
  toolCallPartSchema,
  toolResultPartSchema,
  accessPartSchema,
  finalPartSchema,
  truncatedPartSchema,
  unknownPartSchema,
]);
export type TranscriptPart = z.infer<typeof transcriptPartSchema>;
export type ToolCallPart = z.infer<typeof toolCallPartSchema>;
export type ToolResultPart = z.infer<typeof toolResultPartSchema>;
export type AccessPart = z.infer<typeof accessPartSchema>;
/** Folders, tool groups and project memory something depends on. */
export type TranscriptAccess = Omit<AccessPart, 'type'>;

export const transcriptContentSchema = z.object({
  schemaVersion: z.literal(TRANSCRIPT_VERSION),
  parts: z.array(transcriptPartSchema),
});

export const TRANSCRIPT_ENTRY_KINDS = ['assistant', 'tool_result', 'control'] as const;
export type TranscriptEntryKind = (typeof TRANSCRIPT_ENTRY_KINDS)[number];

export const transcriptEntrySchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  kind: z.enum(TRANSCRIPT_ENTRY_KINDS),
  turn: z.number().int().nonnegative(),
  parts: z.array(transcriptPartSchema),
});
export type TranscriptEntry = z.infer<typeof transcriptEntrySchema>;

/** The scope a piece of history belongs to (§0 bis B). */
export const transcriptScopeSchema = z.object({
  projectId: z.string().nullable(),
  agentId: z.string().nullable(),
  folderIds: z.array(z.string()),
  toolGroups: z.array(z.string()).optional(),
  projectIds: z.array(z.string()).optional(),
  within: withinSchema.optional(),
  /** Set on stored compactions: the scope accounts for everything the summary was built from. */
  complete: z.literal(true).optional(),
});
export type TranscriptScope = z.infer<typeof transcriptScopeSchema>;
