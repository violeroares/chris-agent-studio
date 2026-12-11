import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Memory (CONTEXTO-Y-MEMORIA §7; RF-CTX-06): global and project scopes.
 * Agent memory is R12. `suggested` entries come from the app (compaction) and
 * never reach a model until the user approves them.
 */
export const MEMORY_SCOPES = ['global', 'project'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export const memoryScopeSchema = z.enum(MEMORY_SCOPES);

export const MEMORY_STATUSES = ['active', 'suggested'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];
export const memoryStatusSchema = z.enum(MEMORY_STATUSES);

export const MEMORY_SOURCES = ['user', 'agent'] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];
export const memorySourceSchema = z.enum(MEMORY_SOURCES);

export const memoryTitleSchema = z.string().trim().min(1).max(120);
export const memoryContentSchema = z.string().trim().min(1).max(4_000);

export const memoryDtoSchema = z.object({
  id: entityIdSchema,
  scope: memoryScopeSchema,
  projectId: entityIdSchema.nullable(),
  title: memoryTitleSchema,
  content: memoryContentSchema,
  source: memorySourceSchema,
  status: memoryStatusSchema,
  pinned: z.boolean(),
  sourceThreadId: entityIdSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type MemoryDTO = z.infer<typeof memoryDtoSchema>;

export const memoryListParamsSchema = z
  .object({
    scope: memoryScopeSchema.optional(),
    projectId: entityIdSchema.optional(),
    status: memoryStatusSchema.optional(),
    query: z.string().max(200).optional(),
  })
  .strict();

export const memoryCreateParamsSchema = z
  .object({
    scope: memoryScopeSchema,
    projectId: entityIdSchema.optional(),
    title: memoryTitleSchema,
    content: memoryContentSchema,
    pinned: z.boolean().optional(),
  })
  .strict()
  .refine((value) => (value.scope === 'project') === (value.projectId !== undefined), {
    message: 'projectId is required for project scope and forbidden for global scope',
    path: ['projectId'],
  });

export const memoryUpdateParamsSchema = z
  .object({
    memoryId: entityIdSchema,
    title: memoryTitleSchema.optional(),
    content: memoryContentSchema.optional(),
    pinned: z.boolean().optional(),
    /** Approving a suggestion; rejecting one is a delete. */
    status: z.literal('active').optional(),
  })
  .strict();

export const memoryDeleteParamsSchema = z
  .object({
    memoryId: entityIdSchema,
    /** Rejecting a suggestion: it is removed and not proposed again. Only valid for suggestions. */
    reject: z.boolean().optional(),
  })
  .strict();

export const memoryListResultSchema = z.object({ memories: z.array(memoryDtoSchema) });
export const memoryResultSchema = z.object({ memory: memoryDtoSchema });
