import { z } from 'zod';
import { instructionsSchema } from './agents';
import { entityIdSchema } from './ids';
import { modelRefSchema } from './threads';

/**
 * Projects (MODELO-DATOS §3 "Proyectos y espacios"; RF-PROJ-01, 02, 10, 16;
 * RF-CODE-01), R2 subset: single-agent projects with instructions, granted
 * folders and memory. Coordinator, threads and teams arrive with R5.
 *
 * Folder grants are recorded in R2, always read-only: the Core Host sets the
 * access level and the renderer cannot request one. Associating a folder is not
 * an authorization for tool operations; R3 decides those separately.
 */
export const projectNameSchema = z.string().trim().min(1).max(120);
export const projectDescriptionSchema = z.string().max(2_000);
export const folderPathSchema = z.string().min(1).max(1_024);

export const FOLDER_ACCESS = ['read', 'write'] as const;
export type FolderAccess = (typeof FOLDER_ACCESS)[number];
export const folderAccessSchema = z.enum(FOLDER_ACCESS);

export const FOLDER_KINDS = ['folder', 'repo'] as const;
export type FolderKind = (typeof FOLDER_KINDS)[number];
export const folderKindSchema = z.enum(FOLDER_KINDS);

export const projectFolderDtoSchema = z.object({
  id: entityIdSchema,
  path: folderPathSchema,
  kind: folderKindSchema,
  access: folderAccessSchema,
  /** Workspace trust (ADR-104): an untrusted folder is out of reach of every tool. */
  trusted: z.boolean(),
  addedAt: z.string().datetime(),
});
export type ProjectFolderDTO = z.infer<typeof projectFolderDtoSchema>;

const projectFields = {
  name: projectNameSchema,
  description: projectDescriptionSchema.default(''),
  instructions: instructionsSchema.default(''),
  defaultAgentId: entityIdSchema.nullable().default(null),
  defaultModelRef: modelRefSchema.nullable().default(null),
};

export const projectDtoSchema = z.object({
  id: entityIdSchema,
  name: projectNameSchema,
  description: projectDescriptionSchema,
  instructions: instructionsSchema,
  defaultAgentId: entityIdSchema.nullable(),
  defaultModelRef: modelRefSchema.nullable(),
  folders: z.array(projectFolderDtoSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectDTO = z.infer<typeof projectDtoSchema>;

export const projectsListParamsSchema = z.object({}).strict();
export const projectsCreateParamsSchema = z.object(projectFields).strict();
export type ProjectInput = z.infer<typeof projectsCreateParamsSchema>;
export const projectsUpdateParamsSchema = z.object({ projectId: entityIdSchema, ...projectFields }).strict();
export const projectsDeleteParamsSchema = z.object({ projectId: entityIdSchema }).strict();
/** Opens the native folder dialog; only a path returned here can be granted. */
export const projectsPickFolderParamsSchema = z.object({}).strict();
export const projectsAddFolderParamsSchema = z
  .object({ projectId: entityIdSchema, path: folderPathSchema })
  .strict();
export const projectsRemoveFolderParamsSchema = z
  .object({ projectId: entityIdSchema, folderId: entityIdSchema })
  .strict();

export const projectsListResultSchema = z.object({ projects: z.array(projectDtoSchema) });
export const projectResultSchema = z.object({ project: projectDtoSchema });
export const projectsPickFolderResultSchema = z.object({ path: folderPathSchema.nullable() });
