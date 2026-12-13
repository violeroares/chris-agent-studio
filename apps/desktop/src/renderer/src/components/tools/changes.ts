import type { ToolCallDTO } from '@cas/protocol';

export interface FileChange {
  readonly path: string;
  readonly created: boolean;
  readonly added: number;
  readonly removed: number;
}

/** What the writes that really happened did, file by file, in the order they were first touched. */
export function fileChanges(calls: readonly ToolCallDTO[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const call of calls) {
    if (call.status !== 'succeeded' || (call.toolName !== 'fs.write_file' && call.toolName !== 'fs.edit') || call.view === null) continue;
    const counts = /^\+(\d+) -(\d+)$/.exec(call.view.lines.find((line) => line.label === 'diff')?.value ?? '');
    const before = files.get(call.view.target);
    files.set(call.view.target, {
      path: call.view.target,
      created: before?.created ?? call.view.title === 'Create file',
      added: (before?.added ?? 0) + Number(counts?.[1] ?? 0),
      removed: (before?.removed ?? 0) + Number(counts?.[2] ?? 0),
    });
  }
  return [...files.values()];
}

export const totals = (changes: readonly FileChange[]) =>
  changes.reduce((sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed }), { added: 0, removed: 0 });

export const fileName = (path: string): string => path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? path;
