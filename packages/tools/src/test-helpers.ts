import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GrantedFolder, ToolContext } from '@cas/protocol';

export interface Sandbox {
  /** Canonical granted root. */
  readonly root: string;
  /** A sibling directory that is NOT granted. */
  readonly outside: string;
  readonly base: string;
  folder(access?: 'read' | 'write'): GrantedFolder;
  context(access?: 'read' | 'write', signal?: AbortSignal): ToolContext;
  write(relative: string, content: string): string;
  cleanup(): void;
}

export function makeSandbox(): Sandbox {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'cas-tools-')));
  const root = join(base, 'project');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  const folder = (access: 'read' | 'write' = 'write'): GrantedFolder => ({ id: 'fld_00000000000000000000000000', path: root, access });
  return {
    root,
    outside,
    base,
    folder,
    context: (access = 'write', signal = new AbortController().signal) => ({
      runId: 'run_00000000000000000000000000',
      threadId: 'thr_00000000000000000000000000',
      projectId: 'prj_00000000000000000000000000',
      agentId: null,
      folders: [folder(access)],
      signal,
    }),
    write(relative, content) {
      const target = join(root, ...relative.split('/'));
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, content);
      return target;
    },
    cleanup() {
      rmSync(base, { recursive: true, force: true });
    },
  };
}

/** Junctions work without privileges on Windows; symlinks may not. Returns false when unsupported. */
export function tryLink(target: string, link: string, kind: 'junction' | 'file' | 'dir'): boolean {
  try {
    symlinkSync(target, link, kind);
    return true;
  } catch {
    return false;
  }
}
