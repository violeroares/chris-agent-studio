import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitService } from './git';
import { ProcessSupervisor } from './process-supervisor';

let root = '';
const service = new GitService(new ProcessSupervisor());
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cas-git-')));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  git(repo, 'config', 'user.name', 'Test');
  writeFileSync(join(repo, 'a.txt'), 'uno\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'first');
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('GitService', () => {
  it('says when a folder is not in a repository', async () => {
    mkdirSync(join(root, 'plain'));
    expect(await service.status(join(root, 'plain'))).toBeNull();
  });

  it('reports the branch, the changes and the diff of modified and new files', async () => {
    const repo = join(root, 'repo');
    writeFileSync(join(repo, 'a.txt'), 'dos\n');
    writeFileSync(join(repo, 'nuevo con espacio.txt'), 'x\n');
    const status = (await service.status(repo))!;
    expect(status.branch).toBe('main');
    expect(status.branches).toEqual(['main']);
    expect(status.changes).toEqual([
      { path: 'a.txt', code: ' M' },
      { path: 'nuevo con espacio.txt', code: '??' },
    ]);
    expect(await service.diff(repo, 'a.txt')).toContain('+dos');
    expect(await service.diff(repo, 'nuevo con espacio.txt')).toContain('+x');
    await expect(service.diff(repo, '../fuera.txt')).rejects.toThrow();
  });

  it('switches only when asked and never discards changes', async () => {
    const repo = join(root, 'repo');
    await service.switchBranch(repo, 'otra', true);
    expect((await service.status(repo))!.branch).toBe('otra');
    writeFileSync(join(repo, 'a.txt'), 'en otra\n');
    git(repo, 'commit', '-am', 'second');
    await service.switchBranch(repo, 'main', false);
    writeFileSync(join(repo, 'a.txt'), 'sin guardar\n');
    await expect(service.switchBranch(repo, 'otra', false)).rejects.toThrow();
    expect((await service.status(repo))!.branch).toBe('main');
    await expect(service.switchBranch(repo, '--force', false)).rejects.toThrow(/branch name/);
  });

  it('adds a worktree in an empty folder and lists it', async () => {
    const repo = join(root, 'repo');
    const target = join(root, 'wt');
    mkdirSync(target);
    await service.addWorktree(repo, target, 'rama-wt');
    expect((await service.status(target))!.branch).toBe('rama-wt');
    expect((await service.status(repo))!.worktrees.map((entry) => entry.branch)).toEqual(['main', 'rama-wt']);
  });

  it('does not run the hooks of the repository', async () => {
    const repo = join(root, 'repo');
    writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho ran > hook-ran.txt\n', { mode: 0o755 });
    await service.switchBranch(repo, 'x', true);
    expect((await service.status(repo))!.changes).toEqual([]);
  });
});
