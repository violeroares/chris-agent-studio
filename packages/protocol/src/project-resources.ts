import { z } from 'zod';
import { entityIdSchema } from './ids';
import { SHA256_PATTERN } from './attachments';

/**
 * Project context resources (the project space's Contexto tab).
 *
 * Three honest categories, never mixed:
 * - folders linked to the project (`project_folders`, granted through the
 *   native dialog and workspace trust); their files are browsed in place and
 *   never copied into the app;
 * - files the person incorporated into the project (`project_files`): content
 *   copied into the managed blob store, deduplicated by hash;
 * - documentation and artifacts the app already manages (`project_docs`,
 *   `artifacts`).
 *
 * Pins are references only: pinning a resource records where it lives, it
 * never moves, copies or grants access. Nothing here is sent to the model:
 * availability is not consumption (the agent reads files only through its
 * granted folders, with Pi SDK FIRST).
 */

/** Bounds of what the app stores and previews for project resources. */
export const PROJECT_RESOURCE_LIMITS = {
  /** One incorporated file (same bound as an attachment). */
  maxFileBytes: 20 * 1024 * 1024,
  /** One incorporated batch (the native picker can select several). */
  maxPickFiles: 8,
  /** Bytes of a linked-folder file the preview may read. */
  previewMaxBytes: 2 * 1024 * 1024,
  /** Characters of a text preview (same ceiling as a project document). */
  previewMaxChars: 200_000,
  /** Entries one directory listing may return. */
  listMaxEntries: 500,
} as const;

// ---------------------------------------------------------------- pins

export const PROJECT_PIN_KINDS = ['folder', 'file', 'doc', 'projectFile'] as const;
export type ProjectPinKind = (typeof PROJECT_PIN_KINDS)[number];

export interface ProjectPinRef {
  readonly kind: ProjectPinKind;
  readonly folderId?: string | undefined;
  readonly path?: string | undefined;
  readonly docId?: string | undefined;
  readonly fileId?: string | undefined;
}

/**
 * The stable identity of a pinned resource. Two pins of the same resource
 * share this key, so the table can never hold a duplicate.
 */
export function projectResourceKey(ref: ProjectPinRef): string {
  switch (ref.kind) {
    case 'folder':
      return `folder:${ref.folderId ?? ''}`;
    case 'file':
      return `file:${ref.folderId ?? ''}:${ref.path ?? ''}`;
    case 'doc':
      return `doc:${ref.docId ?? ''}`;
    case 'projectFile':
      return `pfile:${ref.fileId ?? ''}`;
  }
}

export const projectPinDtoSchema = z.object({
  id: entityIdSchema,
  projectId: entityIdSchema,
  kind: z.enum(PROJECT_PIN_KINDS),
  /** Linked folder of a `folder`/`file` pin; null otherwise. */
  folderId: entityIdSchema.nullable(),
  /** Path relative to the folder root (forward slashes) of a `file` pin. */
  path: z.string().min(1).max(400).nullable(),
  /** Project document of a `doc` pin; null otherwise. */
  docId: entityIdSchema.nullable(),
  /** Incorporated file of a `projectFile` pin; null otherwise. */
  fileId: entityIdSchema.nullable(),
  createdAt: z.string().datetime(),
});
export type ProjectPinDTO = z.infer<typeof projectPinDtoSchema>;

export const projectPinsListParamsSchema = z.object({ projectId: entityIdSchema }).strict();
export const projectPinsListResultSchema = z.object({ pins: z.array(projectPinDtoSchema) });

export const projectPinAddParamsSchema = z
  .object({
    projectId: entityIdSchema,
    kind: z.enum(PROJECT_PIN_KINDS),
    folderId: entityIdSchema.optional(),
    path: z.string().trim().min(1).max(400).optional(),
    docId: entityIdSchema.optional(),
    fileId: entityIdSchema.optional(),
  })
  .strict()
  .refine(
    (value) => {
      switch (value.kind) {
        case 'folder':
          return value.folderId !== undefined && value.path === undefined && value.docId === undefined && value.fileId === undefined;
        case 'file':
          return value.folderId !== undefined && value.path !== undefined && value.docId === undefined && value.fileId === undefined;
        case 'doc':
          return value.docId !== undefined && value.folderId === undefined && value.path === undefined && value.fileId === undefined;
        case 'projectFile':
          return value.fileId !== undefined && value.folderId === undefined && value.path === undefined && value.docId === undefined;
      }
    },
    { message: 'the pin kind requires its own resource reference', path: ['kind'] },
  );
export const projectPinResultSchema = z.object({ pin: projectPinDtoSchema });
export const projectPinRemoveParamsSchema = z.object({ pinId: entityIdSchema }).strict();

// ------------------------------------------------- browsing granted folders

export const projectFolderEntriesParamsSchema = z
  .object({
    projectId: entityIdSchema,
    folderId: entityIdSchema,
    /** Path relative to the folder root ('' or '.' for the root); forward slashes. */
    path: z.string().max(400).default(''),
  })
  .strict();

export const projectFolderEntryDtoSchema = z.object({
  name: z.string().min(1).max(255),
  /** Path relative to the folder root, forward slashes; never `..` or absolute. */
  path: z.string().min(1).max(400),
  kind: z.enum(['folder', 'file']),
  sizeBytes: z.number().int().nonnegative().nullable(),
  modifiedAt: z.string().datetime(),
});
export type ProjectFolderEntryDTO = z.infer<typeof projectFolderEntryDtoSchema>;

export const projectFolderEntriesResultSchema = z.object({
  entries: z.array(projectFolderEntryDtoSchema),
  /** The directory holds more than the listing returned. */
  truncated: z.boolean(),
});

// ---------------------------------------------------------------- preview

export const resourcePreviewParamsSchema = z
  .object({
    projectId: entityIdSchema,
    /** File of a linked folder: folderId + path. */
    folderId: entityIdSchema.optional(),
    path: z.string().trim().min(1).max(400).optional(),
    /** Project documentation. */
    docId: entityIdSchema.optional(),
    /** Incorporated project file. */
    fileId: entityIdSchema.optional(),
  })
  .strict()
  .refine(
    (value) => {
      const sources = [value.folderId !== undefined, value.docId !== undefined, value.fileId !== undefined].filter(
        Boolean,
      ).length;
      return sources === 1 && (value.folderId !== undefined) === (value.path !== undefined);
    },
    { message: 'exactly one resource source is required', path: ['projectId'] },
  );

/**
 * What the viewer can show: rendered text, an image, or nothing (binary,
 * oversized or unsupported). The reason is an English code the UI maps to a
 * localized note; never a fabricated preview.
 */
export const resourcePreviewResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    truncated: z.boolean(),
    sizeBytes: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal('image'), dataUrl: z.string(), sizeBytes: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('none'), reason: z.string().min(1).max(64), sizeBytes: z.number().int().nonnegative() }),
]);
export type ResourcePreview = z.infer<typeof resourcePreviewResultSchema>;

// ------------------------------------------------------ incorporated files

export const projectFileDtoSchema = z.object({
  id: entityIdSchema,
  projectId: entityIdSchema,
  name: z.string().min(1).max(255),
  /** Sniffed from the real content in the Core Host, not taken from the name. */
  mimeType: z.string().min(3).max(120),
  kind: z.enum(['image', 'document', 'other']),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256_PATTERN),
  createdAt: z.string().datetime(),
});
export type ProjectFileDTO = z.infer<typeof projectFileDtoSchema>;

export const projectFilesListParamsSchema = z.object({ projectId: entityIdSchema }).strict();
export const projectFilesListResultSchema = z.object({ files: z.array(projectFileDtoSchema) });

/** The native picker as a bridge method: content arrives, never paths. */
export const projectFilesPickParamsSchema = z.object({ projectId: entityIdSchema }).strict();
export const projectFilesPickResultSchema = z.object({
  files: z.array(projectFileDtoSchema),
  /** Files the bounds rejected (oversized, unreadable): reported, not stored. */
  skipped: z.number().int().nonnegative().default(0),
});
export const projectFileRemoveParamsSchema = z.object({ fileId: entityIdSchema }).strict();
export const projectFileRemoveResultSchema = z.object({ ok: z.literal(true) });

// The method names (projectPins.*, projectFolders.entries, projectResources.preview,
// projectFiles.*) live in ./methods, the central registry of bridge methods.
