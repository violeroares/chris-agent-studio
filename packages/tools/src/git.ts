import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { DomainError } from '@cas/protocol';
import type { ProcessSupervisor, SupervisedResult } from './process-supervisor';
import { childEnvironment } from './terminal-tool';

const TIMEOUT_MS = 30_000;
const MAX_CHANGES = 500;
const MAX_BRANCHES = 300;
const MAX_DIFF_CHARS = 60_000;
/** Nothing a repository configures is run on the user's behalf just by looking at it. */
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false'];

export interface GitStatus {
  readonly root: string;
  /** null = detached HEAD. */
  readonly branch: string | null;
  readonly changes: readonly { readonly path: string; readonly code: string }[];
  readonly truncated: boolean;
  readonly branches: readonly string[];
  readonly worktrees: readonly { readonly path: string; readonly branch: string | null }[];
}

/**
 * `git` by absolute path: a bare name would be searched in the working folder first on
 * Windows, and the working folder is the repository being looked at.
 */
function findGit(): string | null {
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const entry of (process.env['PATH'] ?? '').split(delimiter)) {
    if (isAbsolute(entry) && existsSync(join(entry, name))) return join(entry, name);
  }
  return null;
}

/** Looks at repositories and changes branch or adds worktrees when the person asks (UX-08). */
export class GitService {
  constructor(private readonly supervisor: ProcessSupervisor) {}

  private async run(cwd: string, args: readonly string[], signal: AbortSignal = new AbortController().signal): Promise<SupervisedResult> {
    const file = findGit();
    if (file === null) throw new DomainError('TOOL_FAILED', 'git is not installed or not on the PATH');
    return this.supervisor.run({
      file,
      args: [...SAFE, ...args],
      cwd,
      env: { ...childEnvironment(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      timeoutMs: TIMEOUT_MS,
      signal,
      bucket: cwd,
    });
  }

  private async output(cwd: string, args: readonly string[]): Promise<string> {
    const result = await this.run(cwd, args);
    if (result.exitCode !== 0 || result.timedOut) {
      throw new DomainError('TOOL_FAILED', result.output.trim().slice(0, 600) || 'git failed');
    }
    return result.output;
  }

  /** null when the folder is not inside a repository. Changes are limited to the folder. */
  async status(folder: string): Promise<GitStatus | null> {
    const top = await this.run(folder, ['rev-parse', '--show-toplevel']);
    if (top.exitCode !== 0) return null;
    const head = await this.run(folder, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const entries = (await this.output(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', '.']))
      .split('\0')
      .filter((entry) => entry.length > 3);
    const branches = (await this.output(folder, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']))
      .split('\n')
      .filter((line) => line !== '');
    const worktrees = (await this.output(folder, ['worktree', 'list', '--porcelain']))
      .split(/\r?\n\r?\n/)
      .flatMap((block) => {
        const path = /^worktree (.+?)\r?$/m.exec(block)?.[1];
        return path === undefined ? [] : [{ path: resolve(path), branch: /^branch refs\/heads\/(.+?)\r?$/m.exec(block)?.[1] ?? null }];
      });
    return {
      root: resolve(top.output.trim()),
      branch: head.exitCode === 0 ? head.output.trim() : null,
      changes: entries.slice(0, MAX_CHANGES).map((entry) => ({ path: entry.slice(3), code: entry.slice(0, 2) })),
      truncated: entries.length > MAX_CHANGES,
      branches: branches.slice(0, MAX_BRANCHES),
      worktrees,
    };
  }

  /** The diff of one changed file, against HEAD; a new file is shown whole. */
  async diff(folder: string, path: string): Promise<string> {
    const status = await this.status(folder);
    const change = status?.changes.find((entry) => entry.path === path);
    if (status === null || change === undefined) throw new DomainError('VALIDATION', 'that file has no changes');
    const file = join(status.root, change.path);
    if (relative(status.root, file).startsWith('..')) throw new DomainError('VALIDATION', 'path outside the repository');
    const base = ['diff', '--no-ext-diff', '--no-textconv', '--no-color'];
    const result = await this.run(
      status.root,
      change.code === '??' ? [...base, '--no-index', '--', '/dev/null', change.path] : [...base, 'HEAD', '--', change.path],
    );
    // --no-index answers 1 when the files differ.
    if (result.exitCode !== 0 && !(change.code === '??' && result.exitCode === 1)) {
      throw new DomainError('TOOL_FAILED', result.output.trim().slice(0, 600) || 'git failed');
    }
    return result.output.slice(0, MAX_DIFF_CHARS);
  }

  private async checkBranchName(folder: string, name: string): Promise<void> {
    const valid = !name.startsWith('-') && (await this.run(folder, ['check-ref-format', '--branch', name])).exitCode === 0;
    if (!valid) throw new DomainError('VALIDATION', 'not a valid branch name');
  }

  /** Git itself refuses to overwrite uncommitted changes; nothing here forces it. */
  async switchBranch(folder: string, name: string, create: boolean): Promise<void> {
    await this.checkBranchName(folder, name);
    await this.output(folder, ['switch', '--no-guess', ...(create ? ['-c'] : []), name]);
  }

  /** `target` must be an empty folder the person chose; the branch is created if it does not exist. */
  async addWorktree(folder: string, target: string, branch: string): Promise<void> {
    await this.checkBranchName(folder, branch);
    const exists = (await this.run(folder, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).exitCode === 0;
    await this.output(folder, ['worktree', 'add', ...(exists ? ['--', target, branch] : ['-b', branch, '--', target])]);
  }
}
