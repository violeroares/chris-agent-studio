import { afterEach, describe, expect, it } from 'vitest';
import type { PlanDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

const create = {
  replaces: 0,
  title: 'Cambiar el proyecto',
  tasks: [{ ref: 'a', title: 'Leer el proyecto' }, { title: 'Escribir el cambio', after: ['a'] }],
};

type Ctx = Awaited<ReturnType<typeof setup>>;
const plans = async (ctx: Ctx, threadId: string) => (await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId })).plans;

describe('agent work plans (E11.1)', () => {
  it('is created and updated without asking, survives a restart and is never completed by itself', async () => {
    const ctx = await setup({
      script: [
        () => useTool('c1', 'plan__create', create),
        () => useTool('c2', 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'in_progress' }] }),
        () => useTool('c3', 'ls', { path: '.' }),
        () => say('listo'),
        () => say(''), // Reconciliation finds no further status change.
        () => useTool('c4', 'plan__get', {}),
        () => say('sigo'),
      ],
    });
    const { thread } = await ctx.project(tempDir(), 'read');
    const approvals = ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'planifica');
    // Nothing asked: neither the plan tools nor reading a granted folder.
    expect(approvals).toEqual([]);
    await ctx.restart();
    const [plan] = await plans(ctx, thread.id);
    expect(plan).toMatchObject({
      number: 1,
      state: 'active',
      version: 2,
      tasks: [
        { key: 't1', status: 'in_progress' },
        { key: 't2', status: 'pending', after: ['t1'] },
      ],
    });
    // What ran while the task was in progress is recorded by the app, not claimed by the agent.
    expect(plan!.tasks[0]!.observed).toEqual([{ tool: 'fs.list', ok: 1, failed: 0 }]);
    expect(plan!.anchor.runId).not.toBeNull();
    // Acknowledgements are short: the plan is not sent back.
    expect(JSON.stringify(ctx.requests[1]!.messages.at(-1))).not.toContain('Escribir el cambio');

    await ctx.runUntilSettled(thread.id, 'continúa');
    expect(JSON.stringify(ctx.requests.at(-1)!.messages.at(-1))).toContain('Escribir el cambio');
  });

  it('refuses arguments that are not a plan and keeps what there was', async () => {
    const ctx = await setup({
      script: [() => useTool('c1', 'plan__create', { ...create, tasks: [{ title: 'x', status: 'done' }] }), () => say('ok')],
    });
    const { thread } = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(thread.id, 'planifica');
    expect((await ctx.toolCalls(thread.id))[0]).toMatchObject({ status: 'failed', errorCode: 'INVALID_ARGUMENTS' });
    expect(await plans(ctx, thread.id)).toEqual([]);
  });
});
