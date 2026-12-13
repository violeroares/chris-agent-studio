import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { estimateTokens } from '@cas/core';
import { DomainError, type ModelEvent, type ModelRequest, type RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/**
 * R3.1 E7: the stages together, over the real services and tools with a simulated model. What each
 * stage does on its own is covered by its own tests.
 */

afterEach(runCleanups);

async function workspace(script: Step[], access: 'read' | 'write' = 'read', extra: Parameters<typeof setup>[0] = {}) {
  const folder = tempDir();
  writeFileSync(join(folder, 'big.txt'), Array.from({ length: 700 }, (_, i) => `line ${String(i + 1)} ${'data '.repeat(60)}`).join('\n'));
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, access);
  ctx.answerApprovals('allow_once');
  const runs = async (): Promise<RunDTO[]> => (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: made.thread.id })).runs;
  const send = (text: string): Promise<RunDTO> => ctx.runUntilSettled(made.thread.id, text);
  const resume = async (runId: string): Promise<RunDTO> => {
    await ctx.call('run.resume', { runId });
    for (let i = 0; i < 20000; i += 1) {
      const run = (await runs()).find((candidate) => candidate.id === runId)!;
      if (!['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('run did not settle');
  };
  const count = (sql: string): number => ctx.driver.get<{ n: number }>(sql)!.n;
  return { folder, ctx, send, resume, runs, count, ...made };
}

const sent = (request: ModelRequest): string => JSON.stringify(request.messages);
const read = (line: number): ModelEvent[] => useTool(`r${String(line)}`, 'fs__read_file', { path: 'big.txt', startLine: line, maxLines: 1 });

/** Tools that reach the user's files or run commands, as opposed to the app's own. */
const folderTools = (request: ModelRequest) => (request.tools ?? []).filter((tool) => /^(fs|terminal)__/.test(tool.name));

describe('R3.1 E7: one long run through everything that can interrupt it', () => {
  it('compacts several times, survives failures, cut replies and a restart, and finishes', async () => {
    const script: Step[] = [];
    let line = 0;
    // Reads, and every tenth step a new file written: different effects along the way.
    const next: Step = () => {
      line += 1;
      return line % 10 === 0 ? useTool(`w${String(line)}`, 'fs__write_file', { path: `out-${String(line)}.txt`, content: 'x' }) : read(line);
    };
    for (let turn = 1; turn <= 240; turn += 1) {
      script.push(next);
      // A dropped connection, then the same step again; and a reply cut at the output limit.
      if (turn % 37 === 0) script.push(() => [new DomainError('CONNECTIVITY', 'dropped') as unknown as ModelEvent]);
      if (turn === 90) script.push(() => [{ type: 'text_delta', text: 'half ' }, { type: 'stop', reason: 'max_tokens' }]);
    }
    const down: Step = () => [new DomainError('CONNECTIVITY', 'down') as unknown as ModelEvent];
    // The provider stays down: the run pauses, the app is restarted and the work goes on.
    script.push(down, down, down, down);
    for (let turn = 241; turn <= 300; turn += 1) script.push(next);
    script.push(() => say('FINISHED'));
    const made = await workspace(script, 'write', { contextWindow: 16_000, summary: '{"narrative":"SUMMARY-OF-WORK","decisions":["keep reading"]}' });

    const paused = await made.send('ORIGINAL-REQUEST read the file');
    expect(paused).toMatchObject({ status: 'interrupted', stopReason: 'provider_transient' });
    await made.ctx.restart();
    made.ctx.answerApprovals('allow_once');
    const done = await made.resume(paused.id);
    expect(done.status).toBe('completed');

    const summaries = made.ctx.requests.filter((request) => request.tools === undefined);
    const inferences = made.ctx.requests.filter((request) => request.tools !== undefined);
    expect(summaries.length).toBeGreaterThan(2);
    expect(inferences.length).toBeGreaterThan(300);
    // Each step ran exactly once, whatever happened around it.
    expect(made.count('SELECT COUNT(*) AS n FROM tool_calls')).toBe(300);
    expect(made.count("SELECT COUNT(*) AS n FROM tool_calls WHERE status = 'succeeded'")).toBe(300);
    // What was asked and what was last read are still in front of the model.
    const last = sent(inferences.at(-1)!);
    expect(last).toContain('ORIGINAL-REQUEST');
    expect(last).toContain('SUMMARY-OF-WORK');
    expect(last).toContain('line 299 ');
    expect(made.count("SELECT COUNT(*) AS n FROM operation_journal WHERE phase = 'intent' AND tool_name = 'fs.write_file'")).toBe(30);
    expect(existsSync(join(made.folder, 'out-300.txt'))).toBe(true);
    expect(made.count('SELECT COUNT(*) AS n FROM compactions WHERE superseded_by IS NULL')).toBe(1);
  }, 240_000);
});

describe('R3.1 E7: context budget of large local models', () => {
  // Preventive threshold: input plus the output reservation over 80 % of the window.
  it.each([
    [131_072, 32_000, 72_857],
    [262_144, 32_000, 177_715],
  ])('window %i with %i of output summarizes past about %i tokens of input, not before', async (window, output, threshold) => {
    // Sized with the app's own estimate, which it inflates by 10 % before comparing.
    const perChar = estimateTokens('word '.repeat(2_000)) / 10_000;
    const reply = (tokens: number): Step => () => say('word '.repeat(Math.round(tokens / 1.1 / perChar / 5)));
    const attempt = async (tokens: number) => {
      const made = await workspace([reply(10), reply(tokens), () => say('next'), () => say('spare')], 'read', {
        contextWindow: window,
        maxOutputTokens: output,
        summary: '{"narrative":"SUMMARY"}',
      });
      await made.send('ORIGINAL-REQUEST');
      await made.send('and the long one');
      expect((await made.send('go on')).status).toBe('completed');
      const summarized = made.ctx.requests.some((request) => request.tools === undefined);
      return { summarized, request: made.ctx.requests.filter((request) => request.tools !== undefined).at(-1)! };
    };
    const below = await attempt(threshold - 6_000);
    expect(below.summarized).toBe(false);
    expect(below.request.maxOutputTokens).toBe(output);
    const above = await attempt(threshold + 2_000);
    expect(above.summarized).toBe(true);
    expect(above.request.maxOutputTokens).toBe(output);
    expect(sent(above.request)).toContain('SUMMARY');
    expect(sent(above.request)).toContain('go on');
  }, 60_000);
});

describe('R3.1 E7: a filtered reply', () => {
  const filtered: Step = () => [
    { type: 'tool_call', id: 'w', name: 'fs__write_file', arguments: JSON.stringify({ path: 'out.txt', content: 'x' }) },
    { type: 'stop', reason: 'content_filter' },
  ];

  it('runs nothing, and continuing by hand neither replays nor authorizes the call', async () => {
    const made = await workspace([filtered, () => say('nothing else')], 'write');
    const paused = await made.send('write it');
    expect(paused).toMatchObject({ status: 'interrupted', stopReason: 'content_filtered' });
    expect(existsSync(join(made.folder, 'out.txt'))).toBe(false);
    expect((await made.resume(paused.id)).status).toBe('completed');
    expect(existsSync(join(made.folder, 'out.txt'))).toBe(false);
    expect(made.count('SELECT COUNT(*) AS n FROM approvals')).toBe(0);
  });

  it('asks again through every control when the model repeats the call after continuing', async () => {
    const again: Step = () => useTool('w2', 'fs__write_file', { path: 'out.txt', content: 'x' });
    const made = await workspace([filtered, again, () => say('done')], 'write');
    const paused = await made.send('write it');
    await made.resume(paused.id);
    expect(made.count('SELECT COUNT(*) AS n FROM approvals')).toBe(1);
  });
});

describe('R3.1 E7: a reply that ends without a reason (PV-26)', () => {
  // What an adapter yields when a server closes properly without saying why: see its own tests.
  it('does not run a call whose arguments are not complete', async () => {
    const broken: Step = () => [
      { type: 'tool_call', id: 'w', name: 'fs__write_file', arguments: '{"path":"out.txt","content":"x' },
      { type: 'stop', reason: 'tool_use' },
    ];
    const made = await workspace([broken, () => say('sorry')], 'write');
    expect((await made.send('write it')).status).toBe('completed');
    expect(existsSync(join(made.folder, 'out.txt'))).toBe(false);
    expect(made.count('SELECT COUNT(*) AS n FROM approvals')).toBe(0);
  });
});

describe('R3.1 E7: what the integral review found', () => {
  const parts = (request: ModelRequest): string[] => request.messages.flatMap((message) => message.parts.map((part) => part.type));

  it('sends Anthropic only a placeholder for tool use it may no longer see', async () => {
    const made = await workspace([() => read(1), () => say('seen'), () => say('again')], 'read', { providerKind: 'anthropic' });
    await made.send('look');
    await made.ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
    expect((await made.send('and now?')).status).toBe('completed');
    const request = made.ctx.requests.at(-1)!;
    expect(folderTools(request)).toEqual([]);
    // With the app's own tools on offer the pair stays a tool block, holding only the host's placeholder.
    expect(parts(request).filter((type) => type !== 'text')).toEqual(['tool_call', 'tool_result']);
    expect(request.messages.flatMap((message) => message.parts).flatMap((part) => (part.type === 'tool_call' ? [[part.name, part.arguments]] : []))).toEqual([['omitted_tool', '{}']]);
    expect(sent(request)).toContain('omitted_tool');
    expect(sent(request)).not.toContain('fs__read_file');
  });

  it('asks for no more summary once what it was reading is revoked', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const reads: Step[] = Array.from({ length: 40 }, (_, i) => () => read(i + 1));
    const made = await workspace([...reads, () => say('done')]);
    const summaries = (): number => made.ctx.requests.filter((request) => request.tools === undefined).length;
    await made.send('read');
    revoke = () => made.ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
    // The first summary request revokes the folder while it is being answered.
    let asked = 0;
    made.ctx.script.push(...Array.from({ length: 10 }, (): Step => () => {
      asked += 1;
      if (asked === 1) void revoke();
      return say('{"narrative":"S"}');
    }));
    const before = summaries();
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef }).catch(() => undefined);
    expect(summaries() - before).toBe(1);
  });

  it('stores no summary for a conversation deleted while it was being made', async () => {
    const made = await workspace([() => read(1), () => say('a '.repeat(400)), () => say('b '.repeat(400))]);
    await made.send('one');
    await made.send('two');
    let remove: Promise<unknown> = Promise.resolve();
    made.ctx.script.push(() => {
      remove = made.ctx.call('threads.delete', { threadId: made.thread.id });
      return say('{"narrative":"S"}');
    });
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef }).catch(() => undefined);
    await remove;
    expect(made.count('SELECT COUNT(*) AS n FROM compactions')).toBe(0);
  });
});
