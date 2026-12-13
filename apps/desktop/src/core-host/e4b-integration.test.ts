import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelMessage, ModelRequest, ProviderDTO, RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

afterEach(runCleanups);

async function workspace(script: Step[], extra: Parameters<typeof setup>[0] = {}, files: Record<string, string> = {}) {
  const folder = tempDir();
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, 'write');
  return { folder, ctx, ...made };
}

const read = (path: string, id = 'r'): Step => () => useTool(id, 'fs__read_file', { path });
const write = (path: string, content: string): Step => () => useTool('w', 'fs__write_file', { path, content });
const sent = (request: ModelRequest): string => JSON.stringify(request.messages);
/** A file of distinct lines, about `chars` long. */
const big = (tag: string, chars = 6_000): string =>
  Array.from({ length: Math.ceil(chars / 40) }, (_, i) => `${tag} row ${String(i).padStart(4, '0')} ${'x'.repeat(24)}`).join('\n');

/** Every tool call is answered by exactly one result, in the message that follows it. */
function expectValidPairs(messages: readonly ModelMessage[]): void {
  messages.forEach((message, index) => {
    const calls = message.parts.flatMap((part) => (part.type === 'tool_call' ? [part.id] : []));
    if (calls.length === 0) return;
    expect(messages[index + 1]?.parts.flatMap((part) => (part.type === 'tool_result' ? [part.callId] : []))).toEqual(calls);
  });
}

const SECRETS = ['SECRET-READ', 'SECRET-SAID', 'SECRET-ARG', 'SECRET-EARLY', 'SECRET-TARGET'];

describe('R3.1 E4b: what was seen with a revoked permission is not sent again', () => {
  const script = (): Step[] => [
    // Fails before any folder is attributed to it.
    () => useTool('e', 'fs__edit', { path: 'missing-SECRET-EARLY.txt', oldText: 'SECRET-EARLY', newText: 'b', expectedSha256: '0'.repeat(64) }),
    read('a.txt'),
    () => [{ type: 'text_delta', text: 'I saw SECRET-SAID' }, ...write('SECRET-TARGET.txt', 'copy of SECRET-ARG')({ model: '', messages: [] })],
    () => say('done'),
    () => say('again'),
  ];

  it('drops arguments, results and intermediate text once the folder is removed, also on another provider', async () => {
    const { ctx, thread, project, folderId } = await workspace(script(), {}, { 'a.txt': 'SECRET-READ' });
    ctx.answerApprovals('allow_once');
    const { provider } = await ctx.call<{ provider: ProviderDTO }>('providers.upsert', {
      kind: 'openai', name: 'local', location: 'local', baseUrl: 'http://127.0.0.1:1/v1',
    });
    const first = await ctx.runUntilSettled(thread.id, 'go', { providerId: provider.id, modelId: 'scripted-model' });
    expect(first.status).toBe('completed');
    for (const secret of SECRETS) expect(sent(ctx.requests[3]!)).toContain(secret);

    await ctx.call('projects.removeFolder', { projectId: project.id, folderId });
    await ctx.runUntilSettled(thread.id, 'and now?');
    const request = ctx.requests.at(-1)!;
    for (const secret of SECRETS) expect(sent(request)).not.toContain(secret);
    expectValidPairs(request.messages);
    expect(request.messages.flatMap((message) => message.parts).filter((part) => part.type === 'tool_call')).toHaveLength(3);
    // What was recorded is untouched.
    expect(JSON.stringify(ctx.driver.all('SELECT content_json FROM run_entries'))).toContain('SECRET-ARG');
  });

  it('does the same when the agent loses the tool group', async () => {
    const { ctx, thread } = await workspace(script(), {}, { 'a.txt': 'SECRET-READ' });
    ctx.answerApprovals('allow_once');
    const { agent } = await ctx.call<{ agent: { id: string } }>('agents.create', {
      name: 'a', toolPolicy: { files: true, terminal: false },
    });
    await ctx.call('threads.assign', { threadId: thread.id, agentId: agent.id });
    await ctx.runUntilSettled(thread.id, 'go');
    await ctx.call('agents.update', { agentId: agent.id, name: 'a', toolPolicy: { files: false, terminal: false } });
    await ctx.runUntilSettled(thread.id, 'and now?');
    for (const secret of SECRETS) expect(sent(ctx.requests.at(-1)!)).not.toContain(secret);
  });

  it('treats history without recorded access as unknown', async () => {
    const { ctx, thread } = await workspace(script(), {}, { 'a.txt': 'SECRET-READ' });
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'go');
    ctx.driver.run(`UPDATE run_entries SET content_json = json_set(content_json, '$.parts', json(
      (SELECT json_group_array(json(value)) FROM json_each(content_json, '$.parts') WHERE json_extract(value, '$.type') <> 'access')))
      WHERE kind = 'assistant'`);
    await ctx.restart();
    await ctx.runUntilSettled(thread.id, 'and now?');
    for (const secret of SECRETS) expect(sent(ctx.requests.at(-1)!)).not.toContain(secret);
    expectValidPairs(ctx.requests.at(-1)!.messages);
  });

  it('ignores a summary made from it, and keeps it out of the host facts', async () => {
    const { ctx, thread, project, folderId } = await workspace(
      [...script(), () => say('later'), () => say('after')],
      { contextWindow: 200_000, summary: '{"narrative":"SECRET-SUMMARY"}' },
      { 'a.txt': big('SECRET-READ') },
    );
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'go');
    await ctx.runUntilSettled(thread.id, 'two');
    await ctx.call('context.compact', { threadId: thread.id, modelRef: ctx.modelRef });
    await ctx.runUntilSettled(thread.id, 'three');
    expect(sent(ctx.requests.at(-1)!)).toContain('SECRET-SUMMARY');
    await ctx.call('projects.removeFolder', { projectId: project.id, folderId });
    await ctx.runUntilSettled(thread.id, 'four');
    for (const secret of [...SECRETS, 'SECRET-SUMMARY']) expect(sent(ctx.requests.at(-1)!)).not.toContain(secret);
  });
});

describe('R3.1 E4b: old results give way before anything is summarized', () => {
  const reads = (count: number): Step[] => Array.from({ length: count }, (_, i) => read(`f${String(i)}.txt`, `r${String(i)}`));
  const files = (count: number): Record<string, string> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${String(i)}.txt`, big(`FILE-${String(i)}-END`)]));

  it('leaves out only the oldest reads of earlier requests, in the request and nowhere else', async () => {
    const { ctx, thread } = await workspace(
      [...reads(4), () => say('one'), read('f4.txt', 'r4'), () => say('two'), read('f5.txt', 'r5'), read('f6.txt', 'r6'), () => say('done')],
      { contextWindow: 24_000, summary: '{"narrative":"s"}' },
      files(7),
    );
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'first');
    await ctx.runUntilSettled(thread.id, 'second');
    const run = await ctx.runUntilSettled(thread.id, 'LITERAL-REQUEST');
    expect(run.status).toBe('completed');
    const last = ctx.requests.at(-1)!;
    expect(sent(last)).toContain('omitted by the application to save context');
    expect(sent(last)).not.toContain('FILE-0-END row 0001');
    // The previous request and the current one stay whole, and so does the newest of what is older.
    for (const kept of [3, 4, 5, 6]) expect(sent(last)).toContain(`FILE-${String(kept)}-END row 0001`);
    expect(sent(last)).toContain('LITERAL-REQUEST');
    for (const request of ctx.requests) expectValidPairs(request.messages);
    // Omitting was enough: no summary was asked for.
    expect(ctx.requests.every((request) => request.tools !== undefined)).toBe(true);
    expect(JSON.stringify(ctx.driver.all('SELECT content_json FROM run_entries'))).toContain('FILE-0-END row 0001');
  });

  it('summarizes rather than leaving out reads of the request being worked on', async () => {
    const { ctx, thread } = await workspace([...reads(12), () => say('done')], { contextWindow: 24_000, summary: '{"narrative":"s"}' }, files(12));
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'LITERAL-REQUEST');
    expect(run.status).toBe('completed');
    expect(ctx.requests.some((request) => request.tools === undefined)).toBe(true);
    for (const request of ctx.requests) {
      expectValidPairs(request.messages);
      expect(sent(request)).not.toContain('omitted by the application');
    }
    expect(ctx.driver.all("SELECT 1 AS n FROM operation_journal WHERE phase = 'intent'")).toHaveLength(12);
  });

  it('survives successive summaries and keeps the record of what was written', async () => {
    let dir = '';
    // The file changed in between, so writing ONCE again really does overwrite something.
    const again: Step = () => {
      writeFileSync(join(dir, 'out.txt'), 'CHANGED');
      return useTool('w2', 'fs__write_file', { path: 'out.txt', content: 'ONCE', expectedSha256: createHash('sha256').update('CHANGED').digest('hex') });
    };
    const { folder, ctx, thread } = await workspace(
      [write('out.txt', 'ONCE'), ...reads(60), again, () => say('done')],
      { contextWindow: 12_000, summary: '{"narrative":"s"}' },
      files(60),
    );
    dir = folder;
    const approvals = ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'LITERAL-REQUEST');
    expect(run.status).toBe('completed');
    expect(ctx.requests.filter((request) => request.tools === undefined).length).toBeGreaterThan(1);
    for (const request of ctx.requests) {
      expectValidPairs(request.messages);
      if (request.tools !== undefined) expect(sent(request)).toContain('LITERAL-REQUEST');
    }
    // Writing over the changed file was checked against it, so it is not a repetition.
    expect(approvals.every((approval) => !approval.view.warnings.some((w) => w.startsWith('repeat_')))).toBe(true);
    expect(sent(ctx.requests.at(-1)!)).toMatch(/- executed: fs\.write_file — .*out\.txt/);
  }, 60_000);

  it('ends instead of compacting for ever when the recent results alone do not fit', async () => {
    const huge = { 'h.txt': big('HUGE', 200_000) };
    const { ctx, thread } = await workspace(
      [read('h.txt'), read('h.txt'), read('h.txt'), () => say('done')],
      { contextWindow: 8_000, summary: '{"narrative":"s"}' },
      huge,
    );
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect({ status: run.status, stopReason: run.stopReason, requests: ctx.requests.length }).toMatchObject({ status: 'interrupted', stopReason: 'context_overflow' });
    expect(ctx.requests.length).toBeLessThan(10);
  });
});

describe('R3.1 E4b: the record kept by the host', () => {
  const factsOf = (request: ModelRequest): string => {
    const text = request.messages.flatMap((message) => message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : []))).join('\n');
    return /<host-record>([\s\S]*?)<\/host-record>/.exec(text)?.[1] ?? '';
  };

  async function withOperations() {
    const made = await workspace(
      [write('ok.txt', '1'), write('no.txt', '2'), write('unsure.txt', '3'), () => say('done'), () => say('a'), () => say('b'), () => say('c')],
      { contextWindow: 200_000, summary: '{"narrative":"s"}' },
      {},
    );
    let asked = 0;
    made.ctx.services.bus.on('approval.requested', (event) => {
      asked += 1;
      const decision = asked === 2 ? 'deny' : 'allow_once';
      queueMicrotask(() => void made.ctx.call('approvals.decide', { approvalId: event.payload.id, decision }));
    });
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    const uncertain = (await made.ctx.toolCalls(made.thread.id)).at(-1)!;
    made.ctx.driver.run("DELETE FROM operation_journal WHERE tool_call_id = ? AND phase = 'outcome'", [uncertain.id]);
    made.ctx.driver.run("UPDATE tool_calls SET status = 'unknown' WHERE id = ?", [uncertain.id]);
    return made;
  }

  it('separates executed, not executed and uncertain, and never turns a manual mark into a verified result', async () => {
    const { ctx, thread } = await withOperations();
    await ctx.runUntilSettled(thread.id, 'two');
    let facts = factsOf(ctx.requests.at(-1)!);
    expect(facts).toMatch(/- executed: fs\.write_file — .*ok\.txt/);
    expect(facts).toMatch(/- not executed \(denied\): fs\.write_file — .*no\.txt/);
    expect(facts).toMatch(/- outcome unknown: fs\.write_file — .*unsure\.txt/);

    const { entries } = await ctx.call<{ entries: { id: string }[] }>('journal.list', { threadId: thread.id, uncertainOnly: true });
    await ctx.call('journal.resolve', { entryId: entries[0]!.id, action: 'mark_done' });
    await ctx.runUntilSettled(thread.id, 'three');
    facts = factsOf(ctx.requests.at(-1)!);
    expect(facts).toMatch(/- outcome unknown, marked as done by the user \(not verified\): fs\.write_file — .*unsure\.txt/);
    expect(facts).not.toMatch(/- executed: fs\.write_file — .*unsure/);
  });

  it('does not name what the current permissions no longer cover', async () => {
    const { ctx, thread, project, folderId } = await withOperations();
    await ctx.call('projects.removeFolder', { projectId: project.id, folderId });
    await ctx.runUntilSettled(thread.id, 'two');
    const facts = factsOf(ctx.requests.at(-1)!);
    expect(facts).not.toContain('.txt');
    expect(facts).toContain('outcome unknown');
  });
});

describe('R3.1 E4b: storage limit and long runs', () => {
  it('stops with its own reason, runs nothing more and cannot be continued', async () => {
    const { ctx, thread } = await workspace(
      [read('a.txt', 'r1'), read('a.txt', 'r2'), write('late.txt', 'x'), () => say('done')],
      { maxTranscriptChars: 7_000 },
      { 'a.txt': big('A') },
    );
    ctx.answerApprovals('allow_once');
    const run: RunDTO = await ctx.runUntilSettled(thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'storage_limit', resumeBlocked: 'storage_limit' });
    const calls = await ctx.toolCalls(thread.id);
    expect(calls.filter((call) => call.status === 'succeeded').length).toBeLessThan(3);
    expect(ctx.requests.length).toBeLessThan(4);
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('reads back only what is new on each inference', async () => {
    const { ctx, thread } = await workspace(
      [...Array.from({ length: 120 }, (_, i) => () => useTool(`r${String(i)}`, 'fs__read_file', { path: 'a.txt', startLine: i + 1, maxLines: 1 })), () => say('done')],
      {},
      { 'a.txt': big('A', 8_000) },
    );
    ctx.answerApprovals('allow_once');
    const loaded: number[] = [];
    const all = ctx.driver.all.bind(ctx.driver);
    ctx.driver.all = ((sql: string, params?: unknown[]) => {
      const rows = all(sql, params);
      if (sql.includes('FROM run_entries') && sql.includes('content_json')) loaded.push(rows.length);
      return rows;
    }) as typeof ctx.driver.all;
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run.status).toBe('completed');
    expect(Math.max(...loaded)).toBeLessThanOrEqual(4);
    expect(loaded.reduce((sum, rows) => sum + rows, 0)).toBeLessThanOrEqual(250);
  }, 180_000);
});

describe('R3.1 E4b: after a restart', () => {
  it('continues an interrupted run with what it had read, under the same permissions', async () => {
    const { ctx, thread } = await workspace([read('a.txt'), write('b.txt', 'x'), () => say('done')], {}, { 'a.txt': 'KEPT-CONTENT' });
    let asked = 0;
    // The read is allowed; the write is left waiting, and the app closes there.
    ctx.services.bus.on('approval.requested', (event) => {
      asked += 1;
      if (asked === 1) queueMicrotask(() => void ctx.call('approvals.decide', { approvalId: event.payload.id, decision: 'allow_once' }));
    });
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    for (let i = 0; i < 500 && asked < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    await ctx.restart();
    await ctx.call('run.resume', { runId });
    for (let i = 0; i < 500 && ctx.requests.length < 3; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent(ctx.requests.at(-1)!)).toContain('KEPT-CONTENT');
    expectValidPairs(ctx.requests.at(-1)!.messages);
  });
});

describe('R3.1 E4b: neither the narration nor the answer follows a lost access', () => {
  /** The second turn starts with line breaks, as many models do. */
  const script = (): Step[] => [
    () => [{ type: 'text_delta', text: 'Reading.' }, ...read('a.txt', 'r1')({ model: '', messages: [] })],
    () => [{ type: 'text_delta', text: '\n\nThe file says SECRET-NARR.' }, ...read('a.txt', 'r2')({ model: '', messages: [] })],
    () => say('FINAL-ANSWER'),
    () => say('again'),
  ];

  it.each([
    ['the folder is removed', async (made: Awaited<ReturnType<typeof workspace>>) => {
      await made.ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
    }],
    ['the conversation moves to another project', async (made: Awaited<ReturnType<typeof workspace>>) => {
      const { project: other } = await made.ctx.call<{ project: { id: string } }>('projects.create', { name: 'other' });
      await made.ctx.call('threads.assign', { threadId: made.thread.id, projectId: other.id });
    }],
  ])('drops both when %s', async (_name, change) => {
    const made = await workspace(script(), {}, { 'a.txt': 'x' });
    made.ctx.answerApprovals('allow_once');
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await change(made);
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    const last = sent(made.ctx.requests.at(-1)!);
    expect(last).not.toContain('SECRET-NARR');
    expect(last).not.toContain('FINAL-ANSWER');
    expect(last).toContain('not included');
    expect(last).not.toContain('stopped before answering');
  });
});

describe('R3.1 E4b: a summary that cuts after an answer nothing is left of', () => {
  it('still does not bring back what was said between the tools', async () => {
    const made = await workspace(
      [
        read('a.txt', 'r1'),
        () => [{ type: 'text_delta', text: 'I saw SECRET-NARR.' }, ...read('a.txt', 'r2')({ model: '', messages: [] })],
        () => [{ type: 'stop', reason: 'end_turn' }],
        () => say('ok '.repeat(400)),
        () => say('after'),
      ],
      { contextWindow: 200_000, summary: '{"narrative":"s"}' },
      { 'a.txt': 'x' },
    );
    const { ctx, thread } = made;
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'one');
    await ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
    await ctx.runUntilSettled(thread.id, `two ${'word '.repeat(400)}`);
    await ctx.call('context.compact', { threadId: thread.id, modelRef: ctx.modelRef });
    expect(ctx.driver.all('SELECT 1 AS n FROM compactions')).not.toHaveLength(0);
    await ctx.runUntilSettled(thread.id, 'three');
    expect(sent(ctx.requests.at(-1)!)).not.toContain('SECRET-NARR');
  });
});
