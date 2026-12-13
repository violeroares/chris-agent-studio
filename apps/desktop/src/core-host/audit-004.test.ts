import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelRequest, ProjectDTO, ThreadSummary } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** Regressions of the independent audit of CAS 0.0.4 (CAS-004-01 to 04): authority and provenance. */
afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

/** A change made while the model is still answering: it lands before the call it answers with. */
function during(change: () => Promise<unknown>, events: ReturnType<Step>): Step {
  return () => {
    void change();
    return events;
  };
}

const create = (title: string, tasks: string[]): ReturnType<Step> =>
  useTool('c1', 'plan__create', { replaces: 0, title, tasks: tasks.map((task) => ({ title: task })) });
const list = useTool('f1', 'fs__list', { path: '.' });
const offered = (request: ModelRequest) => (request.tools ?? []).map((tool) => tool.name);
const note = (request: ModelRequest) => JSON.stringify(request.messages).includes('there is an active work plan');
const sent = (request: ModelRequest) => JSON.stringify([request.messages, request.tools ?? []]);
const newThread = async (ctx: Ctx, projectId?: string) =>
  (await ctx.call<{ thread: ThreadSummary }>('threads.create', projectId === undefined ? {} : { projectId })).thread;

async function folderProject(ctx: Ctx) {
  const folder = tempDir();
  writeFileSync(join(folder, 'dentro.txt'), 'x');
  const made = await ctx.project(folder, 'read');
  await ctx.call('permissions.setSettings', { scope: 'project', targetId: made.project.id, layer: { mode: 'acceptEdits' } });
  return made;
}

describe('CAS-004-01: an inference cannot gain authority while it answers', () => {
  it('refuses a folder tool it was not offered, although the conversation moved to a project that has it', async () => {
    const script: Step[] = [];
    const ctx = await setup({ script, confirmPermissions: true });
    const target = await folderProject(ctx);
    const thread = await newThread(ctx);
    script.push(during(() => ctx.call('threads.assign', { threadId: thread.id, projectId: target.project.id }), list), () => say('ok'));
    ctx.answerApprovals('deny');
    await ctx.runUntilSettled(thread.id, 'lista');
    expect(offered(ctx.requests[0]!)).not.toContain('fs__list');
    expect((await ctx.toolCalls(thread.id))[0]).toMatchObject({ toolName: 'fs.list' });
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('succeeded');
    expect(sent(ctx.requests[1]!)).not.toContain('dentro.txt');
  });

  it('refuses a tool that was not offered even without any change', async () => {
    const script: Step[] = [() => list, () => say('ok')];
    const ctx = await setup({ script, confirmPermissions: true });
    const thread = await newThread(ctx);
    await ctx.runUntilSettled(thread.id, 'lista');
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('succeeded');
  });

  it('refuses a folder attached to the same project after the request was sent', async () => {
    const script: Step[] = [];
    const ctx = await setup({ script, confirmPermissions: true });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const thread = await newThread(ctx, project.id);
    const folder = tempDir();
    writeFileSync(join(folder, 'dentro.txt'), 'x');
    script.push(during(() => ctx.addFolder(project.id, folder), list), () => say('ok'));
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'lista');
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('succeeded');
  });

  it('does not let a permission widened meanwhile run what would have asked', async () => {
    const script: Step[] = [];
    const ctx = await setup({ script, confirmPermissions: true });
    const made = await folderProject(ctx);
    const layer = (value: object) => ctx.call('permissions.setSettings', { scope: 'project', targetId: made.project.id, layer: value });
    await layer({ rules: { ask: ['Read'] } });
    script.push(during(() => layer({ mode: 'bypass' }), list), () => say('ok'));
    const asked = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(made.thread.id, 'lista');
    expect(asked).toHaveLength(1);
    expect((await ctx.toolCalls(made.thread.id))[0]!.status).toBe('denied');
  });

  it('still runs what was offered and allowed, without asking', async () => {
    const script: Step[] = [() => list, () => say('ok')];
    const ctx = await setup({ script, confirmPermissions: true });
    const made = await folderProject(ctx);
    const asked = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(made.thread.id, 'lista');
    expect(asked).toEqual([]);
    expect((await ctx.toolCalls(made.thread.id))[0]!.status).toBe('succeeded');
  });
});

describe('CAS-004-02: a plan keeps the provenance of the request that wrote it', () => {
  it('does not carry a project text to a conversation that left the project', async () => {
    const script: Step[] = [];
    const ctx = await setup({ script, confirmPermissions: true });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const thread = await newThread(ctx, project.id);
    script.push(
      during(() => ctx.call('threads.assign', { threadId: thread.id, projectId: null }), create('P', ['MARK_PROJECT'])),
      () => say('ok'),
      () => useTool('c2', 'plan__get', {}),
      () => say('ok'),
    );
    await ctx.runUntilSettled(thread.id, 'planifica');
    await ctx.runUntilSettled(thread.id, 'enséñame el plan');
    for (const request of ctx.requests.slice(1)) expect(sent({ ...request, messages: request.messages.slice(-1) })).not.toContain('MARK_PROJECT');
    expect((await ctx.toolCalls(thread.id)).at(-1)!.resultText).not.toContain('MARK_PROJECT');
    const origins = ctx.driver.all<{ origin: string }>('SELECT origin_json AS origin FROM plan_events');
    expect(origins.filter((row) => !row.origin.includes(project.id))).toEqual([]);
  });
});

describe('CAS-004-03: what is answered from a plan stays where the plan can be read', () => {
  const answerFromPlan: Step = (request) => say(sent(request).includes('MARK_TASK') ? 'read MARK_TASK' : 'nothing');

  async function readThenLeave(summary?: string) {
    const script: Step[] = [];
    const ctx = await setup({ script, ...(summary === undefined ? {} : { summary, contextWindow: 100_000 }) });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const thread = await newThread(ctx, project.id);
    script.push(() => create('P', ['MARK_TASK']), () => say('ok'), () => useTool('c2', 'plan__get', {}), answerFromPlan);
    await ctx.runUntilSettled(thread.id, 'planifica');
    await ctx.runUntilSettled(thread.id, 'lee el plan');
    expect(JSON.stringify(await ctx.call('messages.list', { threadId: thread.id }))).toContain('read MARK_TASK');
    return { ctx, script, threadId: thread.id };
  }

  it('leaves the derived answer out after the project changes', async () => {
    const { ctx, script, threadId } = await readThenLeave();
    await ctx.call('threads.assign', { threadId, projectId: null });
    script.push(() => say('ok'));
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(sent(ctx.requests.at(-1)!)).not.toContain('MARK_TASK');
  });

  it('keeps it while the project is the same', async () => {
    const { ctx, script, threadId } = await readThenLeave();
    script.push(() => say('ok'));
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(sent(ctx.requests.at(-1)!)).toContain('read MARK_TASK');
  });

  it('does not reach the model through a summary either', async () => {
    const { ctx, script, threadId } = await readThenLeave('{"narrative":"resumen MARK_TASK"}');
    script.push(() => say('b'), () => say('c'));
    await ctx.runUntilSettled(threadId, 'x'.repeat(4_000));
    await ctx.runUntilSettled(threadId, 'y');
    await ctx.call('context.compact', { threadId, modelRef: ctx.modelRef });
    await ctx.call('threads.assign', { threadId, projectId: null });
    script.push(() => say('ok'));
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(sent(ctx.requests.at(-1)!)).not.toContain('MARK_TASK');
  });
});

describe('CAS-004-04: the recovery note does not outlive the access to its plan', () => {
  async function planInFolder() {
    const script: Step[] = [];
    const ctx = await setup({ script, confirmPermissions: true });
    const made = await folderProject(ctx);
    script.push(() => create('P', ['uno']), () => say('ok'));
    await ctx.runUntilSettled(made.thread.id, 'planifica');
    return { ctx, script, made };
  }

  it('drops the note from the next request of a run whose folder was taken away', async () => {
    const { ctx, script, made } = await planInFolder();
    script.push(
      during(() => ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId }), useTool('c2', 'plan__get', {})),
      () => say('ok'),
    );
    await ctx.runUntilSettled(made.thread.id, 'sigue');
    expect(note(ctx.requests.at(-2)!)).toBe(true);
    expect(note(ctx.requests.at(-1)!)).toBe(false);
  });

  it('keeps the same note through the run while the plan can be read', async () => {
    const { ctx, script, made } = await planInFolder();
    script.push(() => useTool('c2', 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'completed' }] }), () => say('ok'));
    await ctx.runUntilSettled(made.thread.id, 'sigue');
    const notes = ctx.requests.slice(-2).map((request) => JSON.stringify(request.messages).match(/there is an active work (plan [^.]*)\./)?.[1]);
    expect(notes).toEqual(['plan 1 · v1 · 0/1 · t1 pending', 'plan 1 · v1 · 0/1 · t1 pending']);
  });
});
