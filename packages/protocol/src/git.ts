import { z } from 'zod';
import { entityIdSchema } from './ids';

export const GIT_STATUS_METHOD = 'git.status';
export const GIT_DIFF_METHOD = 'git.diff';
export const GIT_SWITCH_METHOD = 'git.switch';
export const GIT_WORKTREE_METHOD = 'git.worktree';

export const gitRepositorySchema = z.object({
  /** Top folder of the repository. */
  root: z.string(),
  /** null = detached HEAD. */
  branch: z.string().nullable(),
  changes: z.array(z.object({ path: z.string(), code: z.string().max(2) })),
  truncated: z.boolean(),
  branches: z.array(z.string()),
  worktrees: z.array(z.object({ path: z.string(), branch: z.string().nullable() })),
});
export type GitRepositoryDTO = z.infer<typeof gitRepositorySchema>;

export const gitFolderSchema = z.object({
  folderId: entityIdSchema,
  path: z.string(),
  writable: z.boolean(),
  /** null = the folder is not in a repository, or it could not be read (`error`). */
  repository: gitRepositorySchema.nullable(),
  error: z.string().nullable(),
});
export type GitFolderDTO = z.infer<typeof gitFolderSchema>;

const branchName = z.string().min(1).max(200);
/** The renderer names project folders, never paths. */
const folderRef = { projectId: entityIdSchema, folderId: entityIdSchema };

export const gitStatusParamsSchema = z.object({ projectId: entityIdSchema }).strict();
export const gitStatusResultSchema = z.object({ folders: z.array(gitFolderSchema) });
export const gitDiffParamsSchema = z.object({ ...folderRef, path: z.string().min(1).max(1_000) }).strict();
export const gitDiffResultSchema = z.object({ diff: z.string() });
export const gitSwitchParamsSchema = z.object({ ...folderRef, branch: branchName, create: z.boolean() }).strict();
export const gitWorktreeParamsSchema = z.object({ ...folderRef, branch: branchName }).strict();
/** path null = the person closed the folder dialog. */
export const gitWorktreeResultSchema = z.object({ path: z.string().nullable() });
