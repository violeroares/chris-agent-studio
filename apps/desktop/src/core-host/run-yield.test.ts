import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalDTO, RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition not reached');
}

describe('send now', () => {
  it('closes the run after the step in progress, which is finished and not repeated', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('w', 'fs__write_file', { path: 'a.txt', content: 'done' }), () => say('second request')],
    });
    const { thread } = await ctx.project(folder, 'write');
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'write it', modelRef: ctx.modelRef });
    let pending: ApprovalDTO[] = [];
    await until(async () => (pending = (await ctx.call<{ approvals: ApprovalDTO[] }>('approvals.list', { status: 'pending' })).approvals).length > 0);

    await expect(ctx.call('run.yield', { runId })).resolves.toEqual({ runId, accepted: true });
    await ctx.call('approvals.decide', { approvalId: pending[0]!.id, decision: 'allow_once' });
    const status = async () => (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: thread.id })).runs.find((run) => run.id === runId)!.status;
    await until(async () => (await status()) === 'completed');

    // The operation ran; no further inference was made for this run.
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('done');
    expect(ctx.requests).toHaveLength(1);
    await expect(ctx.call('run.yield', { runId })).resolves.toEqual({ runId, accepted: false });

    // The next request follows the finished work.
    const next = await ctx.runUntilSettled(thread.id, 'and now this');
    expect(next.status).toBe('completed');
    const sent = JSON.stringify(ctx.requests.at(-1)!.messages);
    expect(sent.indexOf('a.txt')).toBeGreaterThan(-1);
    expect(sent.indexOf('and now this')).toBeGreaterThan(sent.indexOf('a.txt'));
  });
});
