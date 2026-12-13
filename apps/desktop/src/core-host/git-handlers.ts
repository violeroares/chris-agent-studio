import {
  DomainError,
  GIT_DIFF_METHOD,
  GIT_STATUS_METHOD,
  GIT_SWITCH_METHOD,
  GIT_WORKTREE_METHOD,
  gitDiffParamsSchema,
  gitStatusParamsSchema,
  gitSwitchParamsSchema,
  gitWorktreeParamsSchema,
  type ProjectDTO,
} from '@cas/protocol';
import { GitService, ProcessSupervisor } from '@cas/tools';
import type { RequestHandler } from './composition';

export interface GitHandlerDeps {
  readonly requireProject: (projectId: string) => ProjectDTO;
  /** True while something is running in a conversation of the project. */
  readonly busy: (projectId: string) => boolean;
  readonly pickFolder: () => Promise<string | null>;
}

/**
 * Repositories of the folders of a project (UX-08). Looking needs the folder to be
 * associated; changing it needs write access and nothing running there.
 */
export function createGitHandlers(deps: GitHandlerDeps): { handlers: Record<string, RequestHandler>; dispose(): Promise<void> } {
  const supervisor = new ProcessSupervisor();
  const git = new GitService(supervisor);

  const folderOf = (projectId: string, folderId: string) => {
    const folder = deps.requireProject(projectId).folders.find((candidate) => candidate.id === folderId);
    if (folder === undefined) throw new DomainError('VALIDATION', 'that folder is not part of the project');
    // Git runs what a repository configures: not in a folder the user does not trust (ADR-104).
    if (!folder.trusted) throw new DomainError('PERMISSION_DENIED', 'the folder is not trusted', { retryable: false });
    return folder;
  };
  const changeable = (projectId: string, folderId: string) => {
    const folder = folderOf(projectId, folderId);
    if (folder.access !== 'write') {
      throw new DomainError('INVALID_REQUEST', 'the folder is read-only: give it write access to change branches or add worktrees');
    }
    if (deps.busy(projectId)) {
      throw new DomainError('INVALID_REQUEST', 'something is running in this project; stop it before changing branches');
    }
    return folder;
  };

  return {
    handlers: {
      [GIT_STATUS_METHOD]: async (params) => {
        const { projectId } = gitStatusParamsSchema.parse(params ?? {});
        const folders = await Promise.all(
          deps.requireProject(projectId).folders.filter((folder) => folder.trusted).map(async (folder) => {
            const base = { folderId: folder.id, path: folder.path, writable: folder.access === 'write' };
            try {
              return { ...base, repository: await git.status(folder.path), error: null };
            } catch (cause) {
              return { ...base, repository: null, error: cause instanceof Error ? cause.message : String(cause) };
            }
          }),
        );
        return { folders };
      },
      [GIT_DIFF_METHOD]: async (params) => {
        const input = gitDiffParamsSchema.parse(params ?? {});
        return { diff: await git.diff(folderOf(input.projectId, input.folderId).path, input.path) };
      },
      [GIT_SWITCH_METHOD]: async (params) => {
        const input = gitSwitchParamsSchema.parse(params ?? {});
        await git.switchBranch(changeable(input.projectId, input.folderId).path, input.branch, input.create);
        return { ok: true };
      },
      [GIT_WORKTREE_METHOD]: async (params) => {
        const input = gitWorktreeParamsSchema.parse(params ?? {});
        changeable(input.projectId, input.folderId);
        // The place of the new worktree is chosen in the system dialog, never sent by the renderer.
        const target = await deps.pickFolder();
        if (target === null) return { path: null };
        // The dialog can stay open for long: access and activity are asked again.
        await git.addWorktree(changeable(input.projectId, input.folderId).path, target, input.branch);
        return { path: target };
      },
    },
    dispose: () => supervisor.dispose(),
  };
}
