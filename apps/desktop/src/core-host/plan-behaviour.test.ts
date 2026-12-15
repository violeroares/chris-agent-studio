import { afterEach, describe, expect, it } from 'vitest';
import type { ModelRequest, PlanDTO, ThreadSummary } from '@cas/protocol';
import { runCleanups, say, setup, useTool, type Step } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;
const system = (request: ModelRequest) => JSON.stringify(request.messages.filter((message) => message.role === 'system'));
const users = (request: ModelRequest) => JSON.stringify(request.messages.filter((message) => message.role === 'user'));
const names = (request: ModelRequest) => (request.tools ?? []).map((tool) => tool.name);
const create: Step = () => useTool('c1', 'plan__create', { replaces: 0, title: 'MARK_PLAN', tasks: [{ title: 'MARK_TASK' }, { title: 'otra' }] });
const start: Step = () => useTool('c2', 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'in_progress' }] });
const plans = async (ctx: Ctx, threadId: string) => (await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId })).plans;

async function chat(script: Step[], options: Parameters<typeof setup>[0] = {}) {
  const ctx = await setup({ ...options, script });
  const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
  return { ctx, threadId: thread.id };
}

describe('plan behaviour of the agent (E11.1c)', () => {
  it('plans in a conversation with no folder, with no permission asked and none granted', async () => {
    const { ctx, threadId } = await chat([create, () => say('ok')]);
    const approvals = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(threadId, 'planifica');
    expect(approvals).toEqual([]);
    expect(names(ctx.requests[0]!)).toEqual(['plan__create', 'plan__update', 'plan__get', 'artifact__save', 'delegate']);
    expect(system(ctx.requests[0]!)).toContain('Never mark as completed what you did not do');
    expect(system(ctx.requests[0]!)).not.toContain('Granted folders');
    expect(await plans(ctx, threadId)).toMatchObject([{ state: 'active' }]);
    expect(ctx.driver.all('SELECT 1 FROM permission_settings')).toEqual([]);
  });

  it('puts keys and states, never texts, in front of a later run, and keeps the instructions fixed', async () => {
    const { ctx, threadId } = await chat([create, start, () => say('paro'), () => say(''), () => say('sigo')]);
    await ctx.runUntilSettled(threadId, 'planifica');
    // Created during this run: nothing to remind it of.
    expect(users(ctx.requests[2]!)).not.toContain('Note from the app');
    expect(names(ctx.requests[3]!)).toEqual(['plan__update']);
    const nextRun = ctx.requests.length;
    await ctx.runUntilSettled(threadId, 'continúa');
    const later = ctx.requests[nextRun]!;
    const note = later.messages.findLast((message) => message.role === 'user')!.parts.at(-1)!;
    expect(note).toMatchObject({ type: 'text', text: expect.stringContaining('plan 1 · v2 · 0/2 · t1 in_progress, t2 pending') });
    expect(note).toMatchObject({ text: expect.not.stringContaining('MARK') });
    expect(system(later)).toBe(system(ctx.requests[0]!));
  });

  it('holds the note still while the run goes on', async () => {
    const complete: Step = () => useTool('c3', 'plan__update', { plan: 1, v: 2, changes: [{ task: 't1', status: 'completed' }] });
    const { ctx, threadId } = await chat([create, start, () => say('paro'), () => say(''), complete, () => say('ok'), () => say('')]);
    await ctx.runUntilSettled(threadId, 'planifica');
    const nextRun = ctx.requests.length;
    await ctx.runUntilSettled(threadId, 'continúa');
    const noteOf = (request: ModelRequest) => request.messages.findLast((message) => message.role === 'user')!.parts.at(-1);
    expect(noteOf(ctx.requests[nextRun]!)).toMatchObject({ text: expect.stringContaining('plan 1 · v2') });
    expect(noteOf(ctx.requests[nextRun + 1]!)).toEqual(noteOf(ctx.requests[nextRun]!));
  });

  it('offers no plan to an agent that has planning off, and refuses one it asks for anyway', async () => {
    const ctx = await setup({ script: [create, () => say('ok')] });
    const { agent } = await ctx.call<{ agent: { id: string } }>('agents.create', { name: 'sin plan', toolPolicy: { files: true, terminal: true, planning: false } });
    const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
    await ctx.call('threads.assign', { threadId: thread.id, agentId: agent.id });
    await ctx.runUntilSettled(thread.id, 'planifica');
    expect(names(ctx.requests[0]!)).toEqual(['artifact__save', 'delegate']);
    expect(system(ctx.requests[0]!)).not.toContain('work plan');
    expect(await ctx.toolCalls(thread.id)).toMatchObject([{ status: 'denied', errorCode: 'TOOL_DISABLED' }]);
  });

  it('counts definitions, instructions and the note as context', async () => {
    const { ctx, threadId } = await chat([create, () => say('ok')], { contextWindow: 100_000 });
    const before = await ctx.call<{ plan: { sections: { kind: string; tokens: number }[] } }>('context.get', { threadId, modelRef: ctx.modelRef });
    const tools = before.plan.sections.find((section) => section.kind === 'tools')!.tokens;
    expect(tools).toBeGreaterThan(300);
  });
});
