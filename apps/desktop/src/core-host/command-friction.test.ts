import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** E6: the queries that each needed a click while dogfooding 0.0.4, repeated, in real runs. */
afterEach(runCleanups);

const QUERIES = [
  'git status --short',
  'git branch --show-current',
  'git status --short; git branch --show-current',
  'git ls-files | Sort-Object',
  "git ls-files | Select-String -Pattern '\\.env'",
  '(Select-String -Path "a.txt" -Pattern "needle").Count',
];

async function scenario(mode: 'acceptEdits' | 'bypass', commands: readonly string[]) {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'needle');
  execFileSync('git', ['init', '-q'], { cwd: folder });
  const script = commands.map((command, i) => () => useTool(`c${String(i)}`, 'terminal__run', { command }));
  const ctx = await setup({ confirmPermissions: true, script: [...script, () => say('done')] });
  const { project, thread } = await ctx.project(folder, 'write');
  await ctx.call('permissions.setSettings', { scope: 'project', targetId: project.id, layer: { mode } });
  const approvals = ctx.answerApprovals('deny');
  await ctx.runUntilSettled(thread.id, 'go');
  return { approvals, calls: await ctx.toolCalls(thread.id) };
}

describe.skipIf(process.platform !== 'win32')('queries run on their own, however often', () => {
  it.each(['acceptEdits', 'bypass'] as const)('in %s mode', async (mode) => {
    const { approvals, calls } = await scenario(mode, [...QUERIES, ...QUERIES]);
    expect(approvals.map((approval) => approval.view.target)).toEqual([]);
    expect(calls.map((call) => call.status)).not.toContain('denied');
  }, 60_000);

  it('still asks in acceptEdits mode for what may write', async () => {
    const { approvals } = await scenario('acceptEdits', ['Set-Content b.txt x']);
    expect(approvals).toHaveLength(1);
  });
});
