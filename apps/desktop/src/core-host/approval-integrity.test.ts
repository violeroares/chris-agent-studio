import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** E0: what CAS 0.0.4 did with a command longer than the approval view could hold. */
afterEach(runCleanups);

const COMMAND = `Set-Content out.txt "${'x'.repeat(4_700)}"`;

describe('approval of a long command', () => {
  it('shows the whole command, can be decided and leaves nothing pending', async () => {
    const ctx = await setup({ script: [() => useTool('c1', 'terminal__run', { command: COMMAND }), () => say('done')] });
    const { thread } = await ctx.project(tempDir(), 'write');
    const asked = ctx.answerApprovals('deny');
    const run = await ctx.runUntilSettled(thread.id, 'go');

    expect(run.status).toBe('completed');
    expect(asked.map((approval) => approval.view.target)).toEqual([COMMAND]);
    const { approvals } = await ctx.call<{ approvals: ApprovalDTO[] }>('approvals.list', {});
    expect(approvals.map((approval) => approval.status)).toEqual(['denied']);
    expect((await ctx.toolCalls(thread.id)).map((call) => call.status)).toEqual(['denied']);
  });
});
