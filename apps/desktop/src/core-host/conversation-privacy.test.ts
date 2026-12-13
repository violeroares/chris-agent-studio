import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

/** Every `table.column` whose text holds the marker. */
export function placesHolding(ctx: Ctx, marker: string): string[] {
  const tables = ctx.driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'memories_fts%'");
  const found = new Set<string>();
  for (const { name } of tables) {
    for (const row of ctx.driver.all<Record<string, unknown>>(`SELECT * FROM "${name}"`)) {
      for (const [column, value] of Object.entries(row)) {
        if (typeof value === 'string' && value.includes(marker)) found.add(`${name}.${column}`);
      }
    }
  }
  return [...found].sort();
}

async function deletedConversation() {
  const ctx = await setup({
    script: [
      () => useTool('c1', 'fs__read_file', { path: 'secreto.txt' }),
      () => useTool('c2', 'plan__update', { tasks: [{ title: 'MARK_PLAN', status: 'in_progress' }] }),
      () => say('MARK_ANSWER'),
    ],
  });
  const folder = tempDir();
  writeFileSync(join(folder, 'secreto.txt'), 'MARK_FILE');
  const { thread } = await ctx.project(folder, 'read');
  await ctx.call('threads.rename', { threadId: thread.id, title: 'MARK_TITLE' });
  await ctx.runUntilSettled(thread.id, 'MARK_USER');
  await ctx.call('threads.delete', { threadId: thread.id });
  return { ctx, thread };
}

describe('deleting a conversation (E11.1a)', () => {
  // Evidence of the defect: turned into `it` by the purge.
  it.fails('leaves none of its content in the database', async () => {
    const { ctx } = await deletedConversation();
    for (const marker of ['MARK_USER', 'MARK_ANSWER', 'MARK_TITLE', 'MARK_FILE', 'MARK_PLAN']) {
      expect(placesHolding(ctx, marker), marker).toEqual([]);
    }
  });
});

describe('the work plan and the scope of a conversation (E11.1a)', () => {
  it('does not give a title written in one project to the model in another', async () => {
    const ctx = await setup({
      script: [
        () => useTool('c1', 'plan__update', { tasks: [{ title: 'MARK_PLAN', status: 'in_progress' }] }),
        () => say('ok'),
        () => useTool('c2', 'plan__update', {}),
        () => say('ok'),
      ],
    });
    const { thread } = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(thread.id, 'planifica');
    const other = await ctx.project(tempDir(), 'read');
    await ctx.call('threads.assign', { threadId: thread.id, projectId: other.project.id });
    await ctx.runUntilSettled(thread.id, 'sigue');
    expect(JSON.stringify(ctx.requests.slice(2))).not.toContain('MARK_PLAN');
  });

  const writePlan = (id: string, tasks: { title: string; status: string }[]) => () => useTool(id, 'plan__update', { tasks });
  const readPlan = (id: string) => () => useTool(id, 'plan__update', {});
  const ui = async (ctx: Ctx, threadId: string) => (await ctx.call<{ tasks: unknown[] }>('plan.get', { threadId })).tasks;
  const last = (ctx: Ctx) => JSON.stringify(ctx.requests.at(-1));

  async function movedAway(after: ReturnType<typeof writePlan>[]) {
    const ctx = await setup({
      script: [writePlan('c1', [{ title: 'MARK_PLAN', status: 'in_progress' }]), () => say('ok'), ...after, () => say('ok')],
    });
    const home = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    const other = await ctx.project(tempDir(), 'read');
    await ctx.call('threads.assign', { threadId: home.thread.id, projectId: other.project.id });
    return { ctx, home, other, threadId: home.thread.id };
  }

  it('refuses to change a plan it may not show, and keeps it for the user', async () => {
    const { ctx, threadId } = await movedAway([writePlan('c2', [{ title: 'otro', status: 'pending' }])]);
    await ctx.runUntilSettled(threadId, 'sigue');
    expect((await ctx.toolCalls(threadId)).at(-1)).toMatchObject({ status: 'failed', errorCode: 'ACCESS_NOT_GRANTED' });
    expect(await ui(ctx, threadId)).toEqual([{ title: 'MARK_PLAN', status: 'in_progress' }]);
    expect(last(ctx)).not.toContain('MARK_PLAN');
    // Nothing about its size either.
    expect(last(ctx)).not.toContain('unfinished task');
  });

  it('gives the plan back where it was written', async () => {
    const { ctx, home, threadId } = await movedAway([readPlan('c2')]);
    await ctx.call('threads.assign', { threadId, projectId: home.project.id });
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(last(ctx)).toContain('MARK_PLAN');
  });

  it('withholds it once one of the folders it was written with is revoked', async () => {
    const ctx = await setup({
      script: [writePlan('c1', [{ title: 'MARK_PLAN', status: 'pending' }]), () => say('ok'), readPlan('c2'), () => say('ok')],
    });
    const home = await ctx.project(tempDir(), 'read');
    const withBoth = await ctx.addFolder(home.project.id, tempDir());
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    await ctx.call('projects.removeFolder', { projectId: home.project.id, folderId: withBoth.folders[1]!.id });
    await ctx.runUntilSettled(home.thread.id, 'sigue');
    expect(last(ctx)).not.toContain('MARK_PLAN');
    expect((await ctx.toolCalls(home.thread.id)).at(-1)?.errorCode).toBe('ACCESS_NOT_GRANTED');
  });

  it('treats a plan with no record of where it was written as not granted', async () => {
    const ctx = await setup({ script: [readPlan('c1'), () => say('ok')] });
    const { thread } = await ctx.project(tempDir(), 'read');
    ctx.driver.run('INSERT INTO thread_plans (thread_id, tasks, updated_at) VALUES (?, ?, ?)', [
      thread.id,
      JSON.stringify([{ title: 'MARK_PLAN', status: 'pending' }]),
      '2026-01-01T00:00:00.000Z',
    ]);
    await ctx.runUntilSettled(thread.id, 'sigue');
    expect(JSON.stringify(ctx.requests)).not.toContain('MARK_PLAN');
  });

  it('keeps where a title was written when only its status changes', async () => {
    const ctx = await setup({
      script: [
        writePlan('c1', [{ title: 'MARK_PLAN', status: 'pending' }]),
        () => say('ok'),
        writePlan('c2', [{ title: 'MARK_PLAN', status: 'completed' }]),
        () => say('ok'),
      ],
    });
    const home = await ctx.project(tempDir(), 'read');
    const folders = () => ctx.driver.get<{ origins_json: string }>('SELECT origins_json FROM thread_plans')!.origins_json;
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    const first = folders();
    await ctx.addFolder(home.project.id, tempDir());
    await ctx.runUntilSettled(home.thread.id, 'termina');
    expect(folders()).toBe(first);
  });
});
