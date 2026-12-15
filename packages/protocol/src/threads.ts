import { z } from 'zod';
import { entityIdSchema } from './ids';
import { attachmentDtoSchema } from './attachments';

/**
 * Conversation data contracts (MODELO-DATOS.md §3 "Conversaciones", R1
 * subset). Threads and messages are persisted in SQLite; these schemas
 * describe the serializable payloads that cross IPC to the renderer.
 *
 * R1 exclusions (ROADMAP): projects, conversation branches, attachments and
 * compaction. Branch columns (parent_message_id, active_leaf_message_id)
 * exist in the schema for forward compatibility but R1 writes null.
 */

export const modelRefSchema = z.object({
  providerId: z.string().min(1).max(64),
  modelId: z.string().min(1).max(200),
});
export type ModelRef = z.infer<typeof modelRefSchema>;

/**
 * Conversation modes. Since CAS 0.0.15 the product has two modes — Chat
 * (general conversations) and Code (development sessions) — and Work is no
 * longer a mode of its own: its features live in Chat and in the shared
 * projects. The 'work' value stays in the schema as LEGACY so conversations
 * persisted by 0.0.14 and earlier keep parsing and remain accessible (the
 * renderer classifies them into Chat); no new conversation is created with
 * it. Same policy for the persisted 'mode' setting (methods.ts).
 */
export const THREAD_MODES = ['chat', 'work', 'code'] as const;
export type ThreadMode = (typeof THREAD_MODES)[number];
export const threadModeSchema = z.enum(THREAD_MODES);

export const THREAD_STATUSES = ['active', 'archived'] as const;
export type ThreadStatus = (typeof THREAD_STATUSES)[number];
export const threadStatusSchema = z.enum(THREAD_STATUSES);

export const threadSummarySchema = z.object({
  id: entityIdSchema,
  title: z.string().min(1).max(200),
  mode: threadModeSchema,
  status: threadStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  lastMessageAt: z.string().datetime().nullable(),
  projectId: entityIdSchema.nullable().optional(),
  agentId: entityIdSchema.nullable().optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
});
export type ThreadSummary = z.infer<typeof threadSummarySchema>;

export const MESSAGE_ROLES = ['user', 'assistant', 'system'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];
export const messageRoleSchema = z.enum(MESSAGE_ROLES);

/**
 * Message completion state (R1-UX.1 audit: stopped generations must stay in
 * the visual history). `cancelled` marks the partial reply of a stopped run:
 * it is rendered with the "Generación detenida" state and — per R1-D6 — is
 * excluded from the inference context, never presented as a full answer.
 */
export const MESSAGE_STATUSES = ['complete', 'cancelled', 'incomplete'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const messageStatusSchema = z.enum(MESSAGE_STATUSES);

export const TOKEN_COUNT_KINDS = ['exact', 'estimate'] as const;
export type TokenCountKind = (typeof TOKEN_COUNT_KINDS)[number];
export const tokenCountKindSchema = z.enum(TOKEN_COUNT_KINDS);

/**
 * Persisted assistant content: `content_json` holds
 * `{ schemaVersion, text, reasoning }`. Reasoning is kept separate so the
 * UI can render it differently when the provider exposes it (R1 goal).
 */
/** Offsets into the stored text and reasoning, in Pi's emission order. */
export const replyBoundarySchema = z.object({
  part: z.enum(['text', 'reasoning']),
  offset: z.number().int().nonnegative(),
  textOffset: z.number().int().nonnegative(),
  afterCallId: z.string().optional(),
  at: z.string().datetime(),
});
export type ReplyBoundary = z.infer<typeof replyBoundarySchema>;

export const messageContentSchema = z.object({
  schemaVersion: z.literal(1),
  text: z.string(),
  reasoning: z.string().nullable(),
  boundaries: z.array(replyBoundarySchema).optional(),
});
export type MessageContent = z.infer<typeof messageContentSchema>;

export const messageDtoSchema = z.object({
  id: entityIdSchema,
  threadId: entityIdSchema,
  role: messageRoleSchema,
  text: z.string(),
  reasoning: z.string().nullable(),
  boundaries: z.array(replyBoundarySchema).optional(),
  modelRef: modelRefSchema.nullable(),
  runId: entityIdSchema.nullable(),
  tokenCount: z.number().int().nonnegative().nullable(),
  tokenCountKind: tokenCountKindSchema.nullable(),
  status: messageStatusSchema,
  createdAt: z.string().datetime(),
  /**
   * Attachments the person contributed to this message (0.0.8). Absent or
   * empty for messages without any: older conversations stay compatible.
   */
  attachments: z.array(attachmentDtoSchema).optional(),
});
export type MessageDTO = z.infer<typeof messageDtoSchema>;

export const threadsCreateParamsSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    mode: threadModeSchema.optional(),
    projectId: entityIdSchema.optional(),
    agentId: entityIdSchema.optional(),
    /** The title is a placeholder that the first message may replace. */
    autoTitle: z.boolean().optional(),
  })
  .strict();

export const threadsOrganizeParamsSchema = z
  .object({ threadId: entityIdSchema, pinned: z.boolean().optional(), archived: z.boolean().optional() })
  .strict();
export const threadsForkParamsSchema = z
  .object({ threadId: entityIdSchema, messageId: entityIdSchema, include: z.boolean(), title: z.string().min(1).max(200) })
  .strict();

/** Changes the agent and/or project of a thread; null clears the field. */
export const threadsAssignParamsSchema = z
  .object({
    threadId: entityIdSchema,
    agentId: entityIdSchema.nullable().optional(),
    projectId: entityIdSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => value.agentId !== undefined || value.projectId !== undefined, {
    message: 'agentId or projectId is required',
  });

export const threadsListParamsSchema = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

export const threadsSearchParamsSchema = z
  .object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const threadsGetParamsSchema = z.object({ threadId: entityIdSchema }).strict();
export const threadsRenameParamsSchema = z
  .object({ threadId: entityIdSchema, title: z.string().min(1).max(200) })
  .strict();
export const threadsDeleteParamsSchema = z
  .object({
    threadId: entityIdSchema,
    /** Memory approved from the conversation; kept unless asked. */
    approvedMemories: z.enum(['keep', 'delete']).optional(),
    /** File copies taken for it; kept unless asked. The user's own files are never touched. */
    restorePoints: z.enum(['keep', 'delete']).optional(),
  })
  .strict();

export const messagesListParamsSchema = z
  .object({
    threadId: entityIdSchema,
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict();

export const okResultSchema = z.object({ ok: z.literal(true) });