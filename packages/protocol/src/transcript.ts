import { z } from 'zod';

/**
 * Transcript of a run (R3.1-DISENO §2): what the model produced and what the host answered, in the
 * order it happened. Kept so work done with tools survives the process. The visible messages stay
 * the conversation's history; entries only hold what a message cannot express.
 */
export const TRANSCRIPT_VERSION = 1;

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
});

const KNOWN_PARTS = ['text', 'reasoning', 'tool_call', 'tool_result'];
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
  unknownPartSchema,
]);
export type TranscriptPart = z.infer<typeof transcriptPartSchema>;
export type ToolCallPart = z.infer<typeof toolCallPartSchema>;
export type ToolResultPart = z.infer<typeof toolResultPartSchema>;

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
});
export type TranscriptScope = z.infer<typeof transcriptScopeSchema>;
