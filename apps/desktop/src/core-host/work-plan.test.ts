import { afterEach, describe, expect, it } from 'vitest';
import type { PlanTask } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

const tasks: PlanTask[] = [
  { title: 'Leer el proyecto', status: 'completed' },
  { title: 'Escribir el cambio', status: 'in_progress' },
];

describe('agent work plan (V2.5 E11)', () => {
  it('is kept without asking, survives a restart and is never completed by itself', async () => {
    const ctx = await setup({
      script: [
        () => useTool('c1', 'plan__update', { tasks }),
        () => say('listo'),
        () => useTool('c2', 'plan__update', {}),
        () => say('sigo'),
      ],
    });
    const { thread } = await ctx.project(tempDir(), 'read');
    const approvals = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(thread.id, 'planifica');
    expect(approvals).toHaveLength(0);
    await ctx.restart();
    const stored = await ctx.call<{ tasks: PlanTask[] }>('plan.get', { threadId: thread.id });
    expect(stored.tasks).toEqual(tasks);

    await ctx.runUntilSettled(thread.id, 'continúa');
    const request = ctx.requests[2]!;
    expect(JSON.stringify(request)).toContain('1 unfinished task(s)');
    expect(JSON.stringify(ctx.requests[3]!.messages.at(-1))).toContain('Escribir el cambio');
  });

  it('refuses a list that is not a plan and keeps what there was', async () => {
    const ctx = await setup({
      script: [() => useTool('c1', 'plan__update', { tasks: [{ title: 'x', status: 'done' }] }), () => say('ok')],
    });
    const { thread } = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(thread.id, 'planifica');
    expect((await ctx.toolCalls(thread.id))[0]).toMatchObject({ status: 'failed', errorCode: 'INVALID_ARGUMENTS' });
    expect((await ctx.call<{ tasks: PlanTask[] }>('plan.get', { threadId: thread.id })).tasks).toEqual([]);
  });
});
