import type { PlanDTO } from '@cas/protocol';
import { readFileSync, writeFileSync } from 'node:fs';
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
      () => useTool('c1', 'read', { path: 'secreto.txt' }),
      () => useTool('c2', 'plan__create', { replaces: 0, title: 'MARK_PLAN', tasks: [{ title: 'MARK_PLAN' }] }),
      () => say('MARK_ANSWER'),
    ],
  });
  const folder = tempDir();
  writeFileSync(join(folder, 'secreto.txt'), 'MARK_FILE');
  const { thread } = await ctx.project(folder, 'read');
  ctx.answerApprovals('allow_once');
  await ctx.call('threads.rename', { threadId: thread.id, title: 'MARK_TITLE' });
  await ctx.runUntilSettled(thread.id, 'MARK_USER');
  const run = ctx.driver.get<{ id: string }>('SELECT id FROM runs WHERE thread_id = ?', [thread.id])!.id;
  ctx.driver.run(
    "INSERT INTO delegations (id, parent_thread_id, parent_run_id, parent_call_id, status, activity_json) VALUES ('child', ?, ?, 'c4', 'partial', ?)",
    [thread.id, run, JSON.stringify({ result: 'MARK_DELEGATION' })],
  );
  await ctx.call('threads.delete', { threadId: thread.id });
  return { ctx, thread };
}

describe('deleting a conversation (E11.1a)', () => {
  it('leaves none of its content in the database', async () => {
    const { ctx } = await deletedConversation();
    for (const marker of ['MARK_USER', 'MARK_ANSWER', 'MARK_TITLE', 'MARK_FILE', 'MARK_PLAN', 'MARK_DELEGATION']) {
      expect(placesHolding(ctx, marker), marker).toEqual([]);
    }
  });
});

describe('after a conversation is deleted (E11.1a)', () => {
  it('keeps what statistics and isolation need: rows, states, dates and access records', async () => {
    const { ctx, thread } = await deletedConversation();
    const count = (sql: string) => ctx.driver.get<{ n: number }>(sql, [thread.id])!.n;
    expect(count('SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?')).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM tool_calls WHERE thread_id = ? AND status = 'succeeded' AND access_json IS NOT NULL")).toBe(2);
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE thread_id = ? AND access_json IS NOT NULL')).toBe(1);
  });

  it('takes no content afterwards, whoever writes it', async () => {
    const { ctx, thread } = await deletedConversation();
    const run = ctx.driver.get<{ id: string }>('SELECT id FROM runs WHERE thread_id = ?', [thread.id])!.id;
    const q = (sql: string, ...params: unknown[]) => ctx.driver.run(sql, params);
    q("UPDATE threads SET title = 'MARK_LATE' WHERE id = ?", thread.id);
    q('UPDATE messages SET content_json = ? WHERE thread_id = ?', '{"text":"MARK_LATE"}', thread.id);
    q("INSERT INTO messages (id, thread_id, role, content_json, run_id, status, created_at) VALUES ('msg_late', ?, 'assistant', 'MARK_LATE', ?, 'cancelled', 1)", thread.id, run);
    q("UPDATE tool_calls SET result_text = 'MARK_LATE', input_summary = 'MARK_LATE', view_json = 'MARK_LATE' WHERE thread_id = ?", thread.id);
    q("UPDATE run_steps SET payload_json = 'MARK_LATE' WHERE run_id = ?", run);
    q("UPDATE runs SET attempts_json = 'MARK_LATE', error_json = '{\"code\":\"INTERNAL\",\"message\":\"MARK_LATE\"}' WHERE id = ?", run);
    q("INSERT INTO run_entries (id, run_id, thread_id, seq, kind, turn, content_json, created_at) VALUES ('ent_late', ?, ?, 99, 'assistant', 9, 'MARK_LATE', 1)", run, thread.id);
    q("INSERT INTO thread_plans (thread_id, tasks, updated_at) VALUES (?, 'MARK_LATE', 'x')", thread.id);
    q("INSERT INTO plans (id, thread_id, number, state, version, created_at, updated_at) VALUES ('pln_late', ?, 9, 'active', 1, 1, 1)", thread.id);
    q("INSERT INTO plan_events (plan_id, thread_id, seq, change_json, at) VALUES ('pln_late', ?, 1, 'MARK_LATE', 1)", thread.id);
    q("INSERT INTO delegations (id, parent_thread_id, parent_run_id, parent_call_id, status, activity_json) VALUES ('late', ?, ?, 'c5', 'partial', 'MARK_LATE')", thread.id, run);
    q("INSERT INTO operation_journal (id, run_id, tool_call_id, tool_name, summary, operation_digest, phase, idempotent, trust_level, canonical_json, at) VALUES ('jrn_01ARZ3NDEKTSV4RRFFQ69G5FAV', ?, 'tcl_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'fs.write_file', 'MARK_LATE', ?, 'intent', 0, 'N1', 'MARK_LATE', 1)", run, 'a'.repeat(64));
    expect(placesHolding(ctx, 'MARK_LATE')).toEqual([]);
    // An operation nobody can vouch for stays in view (R3.1), without what described it (D12).
    const journal = await ctx.call<{ entries: { summary: string; toolName: string }[] }>('journal.list', { uncertainOnly: true });
    expect(journal.entries).toMatchObject([{ summary: '—', toolName: 'fs.write_file' }]);
  });

  it('stops a run waiting for approval and neither writes nor reverts any file', async () => {
    const ctx = await setup({ script: [() => useTool('c1', 'write', { path: 'nuevo.txt', content: 'MARK_PENDING' })] });
    const folder = tempDir();
    writeFileSync(join(folder, 'tuyo.txt'), 'intacto');
    const { thread } = await ctx.project(folder, 'write');
    await ctx.call('chat.send', { threadId: thread.id, text: 'MARK_USER', modelRef: ctx.modelRef });
    for (let i = 0; i < 500; i += 1) {
      if (ctx.driver.get('SELECT 1 FROM approvals') !== undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await ctx.call('threads.delete', { threadId: thread.id });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await ctx.restart();
    for (const marker of ['MARK_USER', 'MARK_PENDING']) expect(placesHolding(ctx, marker), marker).toEqual([]);
    expect(readFileSync(join(folder, 'tuyo.txt'), 'utf8')).toBe('intacto');
  });
});

describe('what was saved or learned from a deleted conversation (E11.1a)', () => {
  async function learned(memories?: 'keep' | 'delete') {
    const ctx = await setup({
      script: [() => useTool('c1', 'artifact__save', { title: 'MARK_ART', kind: 'document', content: 'MARK_BODY' }), () => say('ok')],
    });
    const home = await ctx.project(tempDir(), 'read');
    const threadId = home.thread.id;
    await ctx.runUntilSettled(threadId, 'guarda');
    const insert = (id: string, content: string, status: string, source: string, thread: string | null) =>
      ctx.driver.run(
        `INSERT INTO memories (id, scope, scope_id, title, content, source, status, pinned, source_thread_id, created_at, updated_at)
         VALUES (?, 'project', ?, ?, ?, ?, ?, 0, ?, 1, 1)`,
        [id, home.project.id, content, content, source, status, thread],
      );
    insert('mem_01ARZ3NDEKTSV4RRFFQ69G5FA1', 'MARK_SUGGESTED', 'suggested', 'agent', threadId);
    insert('mem_01ARZ3NDEKTSV4RRFFQ69G5FA2', 'MARK_APPROVED', 'active', 'agent', threadId);
    insert('mem_01ARZ3NDEKTSV4RRFFQ69G5FA3', 'MARK_REJECTED', 'suggested', 'agent', threadId);
    insert('mem_01ARZ3NDEKTSV4RRFFQ69G5FA4', 'MARK_MINE', 'active', 'user', null);
    await ctx.call('memory.delete', { memoryId: 'mem_01ARZ3NDEKTSV4RRFFQ69G5FA3', reject: true });
    await ctx.call('threads.delete', { threadId, ...(memories === undefined ? {} : { approvedMemories: memories }) });
    return { ctx, threadId, projectId: home.project.id };
  }

  it('keeps the saved artifact as its own item, without a link to the conversation', async () => {
    const { ctx, projectId } = await learned();
    const { artifacts } = await ctx.call<{ artifacts: unknown[] }>('artifacts.list');
    expect(artifacts).toMatchObject([{ title: 'MARK_ART', threadId: null, projectId }]);
  });

  it('removes what was only suggested or rejected, and keeps approved memory unless asked', async () => {
    const { ctx } = await learned();
    expect(placesHolding(ctx, 'MARK_SUGGESTED')).toEqual([]);
    expect(placesHolding(ctx, 'MARK_REJECTED')).toEqual([]);
    expect(placesHolding(ctx, 'MARK_APPROVED')).toContain('memories.content');
    expect(placesHolding(ctx, 'MARK_MINE')).toContain('memories.content');
  });

  it('removes approved memory when asked, never what the user wrote', async () => {
    const { ctx } = await learned('delete');
    expect(placesHolding(ctx, 'MARK_APPROVED')).toEqual([]);
    expect(placesHolding(ctx, 'MARK_MINE')).toContain('memories.content');
  });

  it('takes no artifact or suggestion from it afterwards', async () => {
    const { ctx, threadId, projectId } = await learned();
    ctx.driver.run(
      "INSERT INTO artifacts (id, thread_id, title, kind, content, pinned, created_at, updated_at) VALUES ('art_late', ?, 'MARK_LATE', 'document', 'MARK_LATE', 0, 'x', 'x')",
      [threadId],
    );
    ctx.driver.run(
      `INSERT INTO memories (id, scope, scope_id, title, content, source, status, pinned, source_thread_id, created_at, updated_at)
       VALUES ('mem_late', 'project', ?, 'MARK_LATE', 'MARK_LATE', 'agent', 'suggested', 0, ?, 1, 1)`,
      [projectId, threadId],
    );
    expect(placesHolding(ctx, 'MARK_LATE')).toEqual([]);
  });
});

describe('the work plan and the scope of a conversation (E11.1a)', () => {
  const create = (id: string, title: string, replaces = 0) => () =>
    useTool(id, 'plan__create', { replaces, title, tasks: [{ title: `${title} tarea` }] });
  const update = (id: string) => () => useTool(id, 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'completed' }] });
  const read = (id: string) => () => useTool(id, 'plan__get', {});
  const ui = async (ctx: Ctx, threadId: string) => (await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId })).plans;
  const results = (ctx: Ctx) => JSON.stringify(ctx.requests.at(-1)!.messages.filter((message) => message.role === 'tool').at(-1));

  async function movedAway(after: ReturnType<typeof create>[]) {
    const ctx = await setup({ script: [create('c1', 'MARK_PLAN'), () => say('ok'), () => say(''), ...after, () => say('ok')] });
    const home = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    const other = await ctx.project(tempDir(), 'read');
    await ctx.call('threads.assign', { threadId: home.thread.id, projectId: other.project.id });
    return { ctx, home, other, threadId: home.thread.id };
  }

  it('does not give a plan written in one project to the model in another', async () => {
    const { ctx, threadId } = await movedAway([read('c2')]);
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(results(ctx)).toContain('There is no plan here.');
    expect(JSON.stringify(ctx.requests.slice(3))).not.toContain('MARK_PLAN');
  });

  it('refuses to change a plan it may not show, and keeps it for the user', async () => {
    const { ctx, threadId } = await movedAway([update('c2')]);
    await ctx.runUntilSettled(threadId, 'sigue');
    expect((await ctx.toolCalls(threadId)).at(-1)).toMatchObject({ status: 'failed' });
    // Nothing about its texts, keys or size.
    expect(results(ctx)).toContain('There is no plan 1 here.');
    expect(await ui(ctx, threadId)).toMatchObject([{ version: 1, state: 'active', tasks: [{ title: 'MARK_PLAN tarea', status: 'pending' }] }]);
  });

  it('lets the new scope start its own plan, keeping the earlier one as history', async () => {
    const { ctx, threadId } = await movedAway([create('c2', 'nuevo')]);
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(await ui(ctx, threadId)).toMatchObject([{ state: 'superseded', title: 'MARK_PLAN' }, { number: 2, state: 'active', title: 'nuevo' }]);
  });

  it('gives the plan back where it was written', async () => {
    const { ctx, home, threadId } = await movedAway([read('c2')]);
    await ctx.call('threads.assign', { threadId, projectId: home.project.id });
    await ctx.runUntilSettled(threadId, 'sigue');
    expect(results(ctx)).toContain('MARK_PLAN tarea');
  });

  it('withholds it once one of the folders it was written with is revoked', async () => {
    const ctx = await setup({ script: [create('c1', 'MARK_PLAN'), () => say('ok'), () => say(''), read('c2'), () => say('ok')] });
    const home = await ctx.project(tempDir(), 'read');
    const withBoth = await ctx.addFolder(home.project.id, tempDir());
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    await ctx.call('projects.removeFolder', { projectId: home.project.id, folderId: withBoth.folders[1]!.id });
    await ctx.runUntilSettled(home.thread.id, 'sigue');
    expect(results(ctx)).not.toContain('MARK_PLAN');
    expect(results(ctx)).toContain('There is no plan here.');
  });

  it('treats a plan with no record of where it was written as not granted', async () => {
    const ctx = await setup({ script: [read('c1'), () => say('ok')] });
    const { thread } = await ctx.project(tempDir(), 'read');
    ctx.driver.run(
      "INSERT INTO plans (id, thread_id, number, state, version, created_at, updated_at) VALUES ('pln_01ARZ3NDEKTSV4RRFFQ69G5FAV', ?, 1, 'active', 1, 1, 1)",
      [thread.id],
    );
    ctx.driver.run("INSERT INTO plan_events (plan_id, thread_id, seq, change_json, at) VALUES ('pln_01ARZ3NDEKTSV4RRFFQ69G5FAV', ?, 1, ?, 1)", [
      thread.id,
      JSON.stringify({ kind: 'created', title: 'MARK_PLAN' }),
    ]);
    await ctx.runUntilSettled(thread.id, 'sigue');
    expect(JSON.stringify(ctx.requests)).not.toContain('MARK_PLAN');
  });

  it('keeps where a title was written when only its status changes', async () => {
    const ctx = await setup({ script: [create('c1', 'MARK_PLAN'), () => say('ok'), () => say(''), update('c2'), () => say('ok')] });
    const home = await ctx.project(tempDir(), 'read');
    const written = () =>
      ctx.driver.all<{ origin_json: string }>("SELECT origin_json FROM plan_events WHERE change_json LIKE '%MARK_PLAN tarea%'");
    await ctx.runUntilSettled(home.thread.id, 'planifica');
    const first = written();
    await ctx.addFolder(home.project.id, tempDir());
    await ctx.runUntilSettled(home.thread.id, 'termina');
    expect(written()).toEqual(first);
    expect((await ui(ctx, home.thread.id))[0]).toMatchObject({ version: 2, tasks: [{ status: 'completed' }] });
  });
});
