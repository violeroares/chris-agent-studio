import { describe, expect, it } from 'vitest';
import { GIT_WORKTREE_METHOD, type ProjectDTO } from '@cas/protocol';
import { createGitHandlers } from './git-handlers';

/** CAS-004-11: what was authorized before the system dialog is asked again after it. */
describe('worktree creation', () => {
  const make = (during: (state: { access: 'read' | 'write'; busy: boolean }) => void) => {
    const state = { access: 'write' as 'read' | 'write', busy: false };
    const { handlers } = createGitHandlers({
      requireProject: () => ({ folders: [{ id: 'fld_01M9PMZW3E9MVV1Q3KAFFPB5M2', path: 'C:/no/such/repository', access: state.access, trusted: true }] }) as unknown as ProjectDTO,
      busy: () => state.busy,
      pickFolder: async () => {
        during(state);
        return 'C:/no/such/target';
      },
    });
    return handlers[GIT_WORKTREE_METHOD]!({ projectId: 'prj_01M9PMZW3E9MVV1Q3KAFFPB5M2', folderId: 'fld_01M9PMZW3E9MVV1Q3KAFFPB5M2', branch: 'rama' });
  };

  it('stops when write access was taken away while the folder was being chosen', async () => {
    await expect(make((state) => (state.access = 'read'))).rejects.toThrow(/read-only/);
  });

  it('stops when something started running meanwhile', async () => {
    await expect(make((state) => (state.busy = true))).rejects.toThrow(/running/);
  });
});
