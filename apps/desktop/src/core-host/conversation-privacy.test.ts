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
  // Evidence of the defect: turned into `it` by the plan isolation.
  it.fails('does not give a title written in one project to the model in another', async () => {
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
});
