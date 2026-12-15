import { afterEach, describe, expect, it } from 'vitest';
import type { MessageDTO, ModelRequest, PlanDTO, ThreadSummary } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;
const create: Step = () => useTool('c1', 'plan__create', { replaces: 0, title: 'P', tasks: [{ title: 'uno' }, { title: 'dos' }] });
const complete = (id: string, v: number, task: string): Step => () => useTool(id, 'plan__update', { plan: 1, v, changes: [{ task, status: 'completed' }] });
const plans = async (ctx: Ctx, threadId: string) => (await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId })).plans;
const userMessages = async (ctx: Ctx, threadId: string) =>
  (await ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId })).messages.filter((message) => message.role === 'user');
const note = (request: ModelRequest) => JSON.stringify(request.messages).match(/there is an active work (plan [^.]*)\./)?.[1] ?? null;
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

async function twoRuns(script: Step[] = [], extra: Partial<Parameters<typeof setup>[0]> = {}) {
  const ctx = await setup({ script: [create, complete('c2', 1, 't1'), () => say('uno hecho'), () => say(''), complete('c3', 2, 't2'), () => say('dos hecho'), () => say(''), ...script], ...extra });
  const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
  await ctx.runUntilSettled(thread.id, 'primera');
  await pause();
  await ctx.runUntilSettled(thread.id, 'segunda');
  return { ctx, threadId: thread.id };
}

const fork = async (ctx: Ctx, threadId: string, messageId: string, include: boolean) =>
  (await ctx.call<{ thread: ThreadSummary }>('threads.fork', { threadId, messageId, include, title: 'rama' })).thread.id;

describe('plans across the life of a conversation (E11.1e)', () => {
  it('forks with the plan as it was at that point, as its own copy', async () => {
    const { ctx, threadId } = await twoRuns();
    const [, second] = await userMessages(ctx, threadId);
    const forked = await fork(ctx, threadId, second!.id, false);
    const [original] = await plans(ctx, threadId);
    const [copy] = await plans(ctx, forked);
    expect(original).toMatchObject({ version: 3, tasks: [{ status: 'completed' }, { status: 'completed' }] });
    expect(copy).toMatchObject({ number: 1, state: 'active', version: 2, tasks: [{ status: 'completed' }, { status: 'pending' }] });
    expect(copy!.id).not.toBe(original!.id);
    expect(copy!.anchor).toEqual(original!.anchor);
  });

  it('gives a fork from before the plan no plan, and keeps the copy when the source is deleted', async () => {
    const { ctx, threadId } = await twoRuns();
    const [first, second] = await userMessages(ctx, threadId);
    const early = await fork(ctx, threadId, first!.id, false);
    expect(await plans(ctx, early)).toEqual([]);
    const later = await fork(ctx, threadId, second!.id, false);
    await ctx.call('threads.delete', { threadId });
    expect(await plans(ctx, later)).toMatchObject([{ tasks: [{ title: 'uno' }, { title: 'dos' }] }]);
    expect(ctx.driver.all('SELECT 1 FROM plan_events WHERE thread_id = ?', [threadId])).toEqual([]);
  });

  it('survives archiving and a restart, and stays with the conversation under another model', async () => {
    const { ctx, threadId } = await twoRuns([() => useTool('c4', 'plan__get', {}), () => say('ok')], {
      // The conversation continues under a different model; it must keep its plan.
      extraModels: [{ id: 'other-model', displayName: 'other', contextWindow: null, maxOutputTokens: null, capabilities: [], source: 'provider_api' }],
    });
    const before = await plans(ctx, threadId);
    await ctx.call('threads.organize', { threadId, archived: true });
    await ctx.restart();
    expect(await plans(ctx, threadId)).toEqual(before);
    await ctx.runUntilSettled(threadId, 'enséñame el plan', { ...ctx.modelRef, modelId: 'other-model' });
    expect((await ctx.toolCalls(threadId)).at(-1)).toMatchObject({ toolName: 'plan.get', status: 'succeeded' });
    expect((await ctx.toolCalls(threadId)).at(-1)!.resultText).toContain('uno');
  });

  it('is left alone by a summary, after which the note says where it stands', async () => {
    const ctx = await setup({
      summary: '{"narrative":"resumen"}',
      contextWindow: 100_000,
      script: [create, () => say('a'), () => say('b'), () => say('c'), () => say('d')],
    });
    const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
    for (const text of ['planifica', 'x'.repeat(4_000), 'y']) await ctx.runUntilSettled(thread.id, text);
    const before = await plans(ctx, thread.id);
    await ctx.call('context.compact', { threadId: thread.id, modelRef: ctx.modelRef });
    await ctx.runUntilSettled(thread.id, 'sigue');
    expect(await plans(ctx, thread.id)).toEqual(before);
    expect(note(ctx.requests.at(-1)!)).toBe('plan 1 · v1 · 0/2 · t1 pending, t2 pending');
  });

  it('keeps the plan when a run fails, and reminds the next one of the unfinished task', async () => {
    const start: Step = () => useTool('c2', 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'in_progress' }] });
    const ctx = await setup({ script: [create, start, () => [new Error('provider gone')], () => say('sigo')] });
    const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
    await ctx.runUntilSettled(thread.id, 'planifica');
    const failed = await plans(ctx, thread.id);
    expect(failed).toMatchObject([{ state: 'active', version: 2, tasks: [{ status: 'in_progress' }, { status: 'pending' }] }]);
    await ctx.restart();
    expect(await plans(ctx, thread.id)).toEqual(failed);
    await ctx.runUntilSettled(thread.id, 'continúa');
    expect(note(ctx.requests.at(-1)!)).toBe('plan 1 · v2 · 0/2 · t1 in_progress, t2 pending');
  });

  it('still shows the plan after a change of project, and keeps its texts from the model there', async () => {
    const ctx = await setup({ script: [create, () => say('ok'), () => useTool('c9', 'plan__get', {}), () => say('ok')] });
    const { thread } = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(thread.id, 'planifica');
    await ctx.call('threads.assign', { threadId: thread.id, projectId: null });
    expect(await plans(ctx, thread.id)).toMatchObject([{ title: 'P', tasks: [{ title: 'uno' }, { title: 'dos' }] }]);
    await ctx.runUntilSettled(thread.id, 'enséñame el plan');
    const read = (await ctx.toolCalls(thread.id)).at(-1)!;
    expect(read.resultText).not.toContain('uno');
  });
});

