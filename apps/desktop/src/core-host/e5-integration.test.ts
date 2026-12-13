import { existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider, OpenAICompatibleProvider, OpenAIProvider, type ProviderFetch } from '@cas/providers';
import { DomainError, type DomainErrorOptions, type DomainErrorCode, type MessageDTO, type ModelEvent, type ModelRequest, type RunDTO } from '@cas/protocol';
import { withRetryAfterSeconds } from './retry-after-fetch';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** Retries of failed inferences and continuation of replies cut off by the output limit (ADR-069). */

afterEach(runCleanups);

async function workspace(script: Step[], extra: Parameters<typeof setup>[0] = {}) {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), Array.from({ length: 600 }, (_, i) => `line ${String(i)} FILE-SECRET`).join('\n'));
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  const revoke = () => ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
  const messages = async (): Promise<MessageDTO[]> =>
    (await ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId: made.thread.id })).messages;
  const send = (text = 'go'): Promise<RunDTO> => ctx.runUntilSettled(made.thread.id, text);
  const runs = async (): Promise<RunDTO[]> => (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: made.thread.id })).runs;
  const settled = async (runId: string): Promise<RunDTO> => {
    for (let i = 0; i < 3000; i += 1) {
      const run = (await runs()).find((candidate) => candidate.id === runId)!;
      if (!['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('run did not settle');
  };
  const resume = async (runId: string): Promise<RunDTO> => {
    await ctx.call('run.resume', { runId });
    return settled(runId);
  };
  return { folder, ctx, revoke, messages, send, runs, settled, resume, ...made };
}

type Made = Awaited<ReturnType<typeof workspace>>;

const failure = (code: DomainErrorCode, options: DomainErrorOptions = {}): DomainError => new DomainError(code, 'x', options);
const answer = (text: string): Step => () => say(text);
const fail = (code: DomainErrorCode = 'CONNECTIVITY', options: DomainErrorOptions = {}): Step => () => [failure(code, options)];
const partial = (text: string, code: DomainErrorCode = 'CONNECTIVITY'): Step => () => [{ type: 'text_delta', text }, failure(code)];
const cut = (text: string): Step => () => [{ type: 'text_delta', text }, { type: 'stop', reason: 'max_tokens' }];
const usage = (): ModelEvent => ({ type: 'usage', inputTokens: 10, outputTokens: 2, exact: true });
const read = (line: number, id = `r${String(line)}`): Step => () => useTool(id, 'fs__read_file', { path: 'a.txt', startLine: line, maxLines: 1 });
const write = (path: string, id = 'w'): Step => () => useTool(id, 'fs__write_file', { path, content: 'x' });
const sent = (request: ModelRequest): string => JSON.stringify(request.messages);
const answers = async (made: Made): Promise<string[]> =>
  (await made.messages()).filter((message) => message.role === 'assistant').map((message) => message.text);

/** Holds the wait between attempts until the run is cancelled. */
function heldWait() {
  let entered: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => (entered = resolve));
  const sleep = (_ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      entered();
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  return { sleep, waiting };
}

/** Tools that reach the user's files or run commands, as opposed to the app's own. */
const folderTools = (request: ModelRequest) => (request.tools ?? []).filter((tool) => /^(fs|terminal)__/.test(tool.name));

describe('R3.1 E5: retries', () => {
  it('tries a transient failure again and keeps only the attempt that worked', async () => {
    const made = await workspace([partial('BROKEN'), answer('whole answer')]);
    const events: unknown[] = [];
    made.ctx.services.bus.on('run.retrying', (event) => events.push(event.payload));
    const run = await made.send();
    expect(run.status).toBe('completed');
    expect(made.ctx.waits).toEqual([2_000]);
    expect(await answers(made)).toEqual(['whole answer']);
    expect(events).toMatchObject([{ runId: run.id, attempt: 1, maxRetries: 3, delayMs: 2_000, textOffset: 0, code: 'CONNECTIVITY' }]);
    // What the failed attempt said stays consultable, outside the answer and the context.
    const steps = made.ctx.driver.all<{ payload_json: string }>("SELECT payload_json FROM run_steps WHERE run_id = ? AND kind = 'error'", [run.id]);
    expect(steps.map((row) => row.payload_json).join()).toContain('BROKEN');
  });

  it('stops after three retries with what was shown last, and can be continued', async () => {
    const made = await workspace([fail(), fail(), fail(), partial('LAST'), answer('at last')]);
    const run = await made.send();
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'provider_transient' });
    expect(made.ctx.requests).toHaveLength(4);
    expect(made.ctx.waits).toEqual([2_000, 8_000, 20_000]);
    expect((await made.messages()).at(-1)).toMatchObject({ text: 'LAST', status: 'incomplete' });
    expect((await made.resume(run.id)).status).toBe('completed');
    expect(sent(made.ctx.requests.at(-1)!)).not.toContain('LAST');
  });

  it('retries a timeout only once', async () => {
    const made = await workspace([fail('TIMEOUT'), fail('TIMEOUT')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'provider_transient' });
    expect(made.ctx.requests).toHaveLength(2);
  });

  it('waits what the provider asks, and stops when it asks for too long', async () => {
    const made = await workspace([fail('RATE_LIMITED', { retryAfterMs: 45_000 }), answer('ok'), fail('RATE_LIMITED', { retryAfterMs: 600_000 })]);
    expect((await made.send()).status).toBe('completed');
    expect(made.ctx.waits).toEqual([45_000]);
    const run = await made.send('again');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'provider_wait' });
    expect(Date.parse(run.stopDetail!)).toBeGreaterThan(Date.now() + 500_000);
    expect(made.ctx.waits).toEqual([45_000]);
  });

  it.each(['AUTH_INVALID', 'INVALID_REQUEST', 'PERMISSION_DENIED'] as const)('does not retry %s', async (code) => {
    const made = await workspace([fail(code)]);
    expect((await made.send()).status).toBe('failed');
    expect(made.ctx.requests).toHaveLength(1);
    expect(made.ctx.waits).toEqual([]);
  });

  it('stops waiting at once when cancelled, and starts nothing else', async () => {
    const held = heldWait();
    const made = await workspace([partial('HALF'), answer('NEVER')], { sleep: held.sleep });
    const { runId } = await made.ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text: 'go', modelRef: made.ctx.modelRef });
    await held.waiting;
    await expect(made.ctx.call('chat.send', { threadId: made.thread.id, text: 'other', modelRef: made.ctx.modelRef })).rejects.toThrow(/active run/);
    await made.ctx.call('run.cancel', { runId });
    expect((await made.settled(runId)).status).toBe('cancelled');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(made.ctx.requests).toHaveLength(1);
    expect(await answers(made)).not.toContain('NEVER');
  });

  it('cancels a retried inference, running none of its calls', async () => {
    let runId = '';
    const made = await workspace([
      fail(),
      () => {
        void made.ctx.call('run.cancel', { runId });
        return useTool('w', 'fs__write_file', { path: 'late.txt', content: 'x' });
      },
    ]);
    ({ runId } = await made.ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text: 'go', modelRef: made.ctx.modelRef }));
    expect((await made.settled(runId)).status).toBe('cancelled');
    expect(existsSync(join(made.folder, 'late.txt'))).toBe(false);
    expect(await made.ctx.toolCalls(made.thread.id)).toEqual([]);
  });

  it('does not run a call whose reply broke off', async () => {
    const made = await workspace([
      () => [{ type: 'tool_call', id: 'w', name: 'fs__write_file', arguments: '{"path":"broken.txt","content":"x"}' }, failure('CONNECTIVITY')],
      answer('done'),
    ]);
    expect((await made.send()).status).toBe('completed');
    expect(existsSync(join(made.folder, 'broken.txt'))).toBe(false);
    expect(await made.ctx.toolCalls(made.thread.id)).toEqual([]);
  });

  it('does not repeat a tool that had run when a later inference fails', async () => {
    const made = await workspace([write('once.txt'), fail(), answer('done')]);
    expect((await made.send()).status).toBe('completed');
    expect((await made.ctx.toolCalls(made.thread.id)).map((call) => call.status)).toEqual(['succeeded']);
    expect(made.ctx.driver.all("SELECT * FROM operation_journal WHERE phase = 'intent'")).toHaveLength(1);
  });

  it('adds up the usage it knows and marks the total as incomplete', async () => {
    const made = await workspace([fail(), () => [usage(), ...say('ok')]]);
    const run = await made.send();
    expect(run.usage).toMatchObject({ inputTokens: 10, outputTokens: 2, inferenceCount: 2, complete: false });
  });

  it('does not take a stream that ends without saying why as an answer', async () => {
    const made = await workspace([() => [{ type: 'text_delta', text: 'HALF' }], answer('whole')]);
    expect((await made.send()).status).toBe('completed');
    expect(await answers(made)).toEqual(['whole']);
  });

  it('counts retries in the safety stop', async () => {
    const reads = Array.from({ length: 499 }, (_, i) => read(i + 1));
    const made = await workspace([...reads, fail(), answer('NEVER')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'round_fuse' });
    expect(made.ctx.requests).toHaveLength(500);
    expect(made.ctx.waits).toEqual([]);
  }, 120_000);

  it('finishes a long run with failures in between', async () => {
    const script: Step[] = [];
    for (let i = 1; i <= 40; i += 1) script.push(read(i), ...(i % 5 === 0 ? [fail(), fail('PROVIDER_UNAVAILABLE')] : []));
    const made = await workspace([...script, answer('finished')]);
    const run = await made.send();
    expect(run.status).toBe('completed');
    expect(await made.ctx.toolCalls(made.thread.id)).toHaveLength(40);
    expect(made.ctx.waits).toHaveLength(16);
    expect((await answers(made)).at(-1)).toContain('finished');
  });

  it('does not send on a retry what was revoked while waiting', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const made = await workspace([read(1), fail(), answer('ok')], { sleep: async () => void (await revoke()) });
    revoke = made.revoke;
    expect((await made.send()).status).toBe('completed');
    expect(sent(made.ctx.requests[1]!)).toContain('FILE-SECRET');
    expect(sent(made.ctx.requests[2]!)).not.toContain('FILE-SECRET');
    expect(sent(made.ctx.requests[2]!)).not.toContain(basename(made.folder));
    expect(folderTools(made.ctx.requests[2]!)).toEqual([]);
  });

  it('does not retry when the failed attempt cannot be saved', async () => {
    const made = await workspace([partial('KEPT'), answer('NEVER')]);
    made.ctx.driver.run("CREATE TRIGGER fail_retry BEFORE INSERT ON run_steps WHEN NEW.kind = 'error' BEGIN SELECT RAISE(ABORT, 'disk'); END");
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'persistence_error' });
    expect(made.ctx.requests).toHaveLength(1);
    expect((await made.messages()).at(-1)).toMatchObject({ text: 'KEPT', status: 'incomplete' });
  });
});

describe('R3.1 E5: replies cut off by the output limit', () => {
  it('continues them and joins the parts once', async () => {
    const made = await workspace([cut('The first half, '), answer('the second half.'), answer('after')]);
    expect((await made.send()).status).toBe('completed');
    expect(await answers(made)).toEqual(['The first half, the second half.']);
    const continuation = made.ctx.requests[1]!.messages.filter((message) => message.role !== 'system');
    expect(continuation.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.stringify(continuation[2])).toContain('cut off');
    await made.send('next');
    const later = sent(made.ctx.requests.at(-1)!);
    expect(later.split('The first half').length).toBe(2);
    expect(later).toContain('The first half, the second half.');
    expect(later).not.toContain('cut off');
  });

  it('joins the parts of an answer given after tools, keeping what was said before them apart', async () => {
    const made = await workspace([
      () => [{ type: 'text_delta', text: 'NARRATION' }, ...read(1)({} as ModelRequest)],
      cut('END-'),
      answer('PART'),
      answer('after'),
    ]);
    await made.send();
    await made.revoke();
    await made.send('next');
    const later = sent(made.ctx.requests.at(-1)!);
    // Both parts depended on the folder, so neither goes back once it is removed.
    expect(later).not.toContain('END-');
    expect(later).not.toContain('PART');
    expect((await answers(made))[0]).toContain('END-PART');
  });

  it('gives up after two continuations, keeps the content and can be continued', async () => {
    const made = await workspace([cut('one '), cut('two '), cut('three '), answer('four'), answer('after')]);
    const run = await made.send();
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(made.ctx.requests).toHaveLength(3);
    expect((await made.messages()).at(-1)).toMatchObject({ text: 'one two three ', status: 'incomplete' });
    expect((await made.resume(run.id)).status).toBe('completed');
    await made.send('next');
    expect(sent(made.ctx.requests.at(-1)!)).toContain('one two three four');
  });

  it('runs no call of a cut off reply, and says so to the model', async () => {
    const made = await workspace([
      () => [{ type: 'tool_call', id: 'w', name: 'fs__write_file', arguments: '{"path":"cut.txt","conte' }, { type: 'stop', reason: 'max_tokens' }],
      answer('ok'),
    ]);
    expect((await made.send()).status).toBe('completed');
    expect(existsSync(join(made.folder, 'cut.txt'))).toBe(false);
    expect((await made.ctx.toolCalls(made.thread.id)).map((call) => call.status)).toEqual(['not_executed']);
    const request = sent(made.ctx.requests[1]!);
    expect(request).toContain('not finished');
    expect(request).not.toContain('conte"');
  });

  it('counts cut off calls as continuations', async () => {
    const cutCall = (id: string): Step => () => [
      { type: 'tool_call', id, name: 'fs__read_file', arguments: '{"path":' },
      { type: 'stop', reason: 'max_tokens' },
    ];
    const made = await workspace([cutCall('a'), cutCall('b'), cutCall('c'), answer('NEVER')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(made.ctx.requests).toHaveLength(3);
    expect((await made.ctx.toolCalls(made.thread.id)).map((call) => call.status)).toEqual(['not_executed', 'not_executed', 'not_executed']);
  });

  it('retries a failed continuation without losing or repeating the earlier part', async () => {
    const made = await workspace([cut('begin '), partial('BROKEN'), answer('end')]);
    expect((await made.send()).status).toBe('completed');
    expect(await answers(made)).toEqual(['begin end']);
    expect(sent(made.ctx.requests[2]!)).toContain('begin ');
  });

  it('stops instead of continuing a part that may no longer be sent', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const made = await workspace([read(1), cut('FROM-FILE '), answer('NEVER')]);
    revoke = made.revoke;
    made.ctx.services.bus.on('run.delta', (event) => {
      if (event.payload.text.includes('FROM-FILE')) void revoke();
    });
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(made.ctx.requests).toHaveLength(2);
    expect((await answers(made)).join()).toContain('FROM-FILE');
  });

  it('compacts before continuing when the request no longer fits', async () => {
    const made = await workspace(
      [answer('old '.repeat(5_000)), answer('older '.repeat(5_000)), cut('part one '.repeat(1_000)), answer('part two')],
      { contextWindow: 16_000, summary: '{"narrative":"SUMMARY"}' },
    );
    await made.send('first');
    await made.send('second');
    const run = await made.send('third');
    expect(run.status).toBe('completed');
    const request = sent(made.ctx.requests.at(-1)!);
    expect(request).toContain('SUMMARY');
    expect(request).toContain('part one');
    expect((await answers(made)).at(-1)).toContain('part two');
  });

  it('stops at the storage limit instead of continuing for ever', async () => {
    const made = await workspace([cut('x'.repeat(2_000)), answer('NEVER')], { maxTranscriptChars: 1_000 });
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'storage_limit' });
    expect(made.ctx.requests).toHaveLength(1);
  });

  it('does not continue when the part cannot be saved', async () => {
    const made = await workspace([cut('KEPT'), answer('NEVER')]);
    made.ctx.driver.run("CREATE TRIGGER fail_entry BEFORE INSERT ON run_entries BEGIN SELECT RAISE(ABORT, 'disk'); END");
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'persistence_error' });
    expect(made.ctx.requests).toHaveLength(1);
  });
});

describe('R3.1 E5: what the review found', () => {
  // What Node's fetch raises when the connection drops while the body is being read.
  const dropped = (): TypeError => new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });

  it('retries a connection that drops while the reply is arriving', async () => {
    const made = await workspace([() => [{ type: 'text_delta', text: 'HALF' }, dropped()], answer('whole')]);
    expect((await made.send()).status).toBe('completed');
    expect(await answers(made)).toEqual(['whole']);
  });

  it('does not retry an unknown failure of the adapter', async () => {
    const made = await workspace([() => [new TypeError('x is not a function')]]);
    expect((await made.send()).status).toBe('failed');
    expect(made.ctx.requests).toHaveLength(1);
  });

  it('survives an absurd wait asked by the provider', async () => {
    const made = await workspace([fail('RATE_LIMITED', { retryAfterMs: 1e16 })]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'provider_wait' });
  });

  it('retries when the summary that recovers from an overflow fails', async () => {
    const summarized = answer('{"narrative":"SUMMARY"}');
    const made = await workspace([answer('old '.repeat(500)), answer('older'), fail('CONTEXT_OVERFLOW'), fail(), summarized, answer('ok'), answer('spare')]);
    await made.send('first');
    await made.send('second');
    expect((await made.send('third')).status).toBe('completed');
    expect(made.ctx.waits).toEqual([2_000]);
  });

  it('retries a connection that drops while the history is being summarized', async () => {
    const summarized = answer('{"narrative":"SUMMARY"}');
    const lost: Step = () => [dropped()];
    const made = await workspace([answer('old '.repeat(500)), answer('older'), fail('CONTEXT_OVERFLOW'), lost, summarized, answer('ok'), answer('spare')]);
    await made.send('first');
    await made.send('second');
    expect((await made.send('third')).status).toBe('completed');
    expect(made.ctx.waits).toEqual([2_000]);
  });

  it('counts no inference for a preparation that failed', async () => {
    // A large history is summarized in several requests, which are the ones without tools.
    const either: Step = (request) => (request.tools === undefined ? say('{"narrative":"SUMMARY"}') : [usage(), ...say('ok')]);
    const made = await workspace([answer('x '.repeat(40_000)), fail(), ...Array.from({ length: 10 }, () => either)], {
      contextWindow: 16_000,
    });
    await made.send('first');
    const run = await made.send('second');
    expect(run.status).toBe('completed');
    expect(made.ctx.waits).toEqual([2_000]);
    expect(run.usage?.complete).not.toBe(false);
  });

  it.each([
    ['was given up on', [cut('one '), cut('two '), cut('three ')]],
    ['failed', [cut('one '), fail('AUTH_INVALID')]],
  ])('leaves the unfinished reply of a run that %s out of later requests', async (_name, script) => {
    const made = await workspace([...script, answer('next answer')]);
    await made.send();
    await made.send('something else');
    const request = sent(made.ctx.requests.at(-1)!);
    expect(request).not.toContain('one ');
    expect(request).not.toContain('cut off');
  });
});

describe('R3.1 E5: how a reply ended and whether its calls run (PV-26)', () => {
  const sse = (...frames: unknown[]): string =>
    frames.map((frame) => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join('');
  const respond =
    (body: string, type = 'text/event-stream'): ProviderFetch =>
    async () => ({
      ok: true,
      status: 200,
      headers: { 'content-type': type },
      body: (async function* () {
        yield new TextEncoder().encode(body);
      })(),
      json: async () => JSON.parse(body) as unknown,
      text: async () => body,
    });
  const adapters = { compatible: OpenAICompatibleProvider, openai: OpenAIProvider, anthropic: AnthropicProvider };
  /** What a real adapter gives the core for a server reply, as one step of the script. */
  async function reply(kind: keyof typeof adapters, body: string, type?: string): Promise<Step> {
    const provider = new adapters[kind]({ baseUrl: 'http://127.0.0.1:1/v1', fetchImpl: respond(body, type) });
    const events: (ModelEvent | Error)[] = [];
    try {
      const request: ModelRequest = { model: 'm', messages: [{ role: 'user', parts: [{ type: 'text', text: 'go' }] }] };
      for await (const event of provider.stream(request, new AbortController().signal)) events.push(event);
    } catch (error) {
      events.push(error as Error);
    }
    return () => events;
  }

  const args = JSON.stringify({ path: 'made.txt', content: 'x' });
  const delta = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'w', function: { name: 'fs__write_file', arguments: args } }] } }] };
  const finish = (reason: string) => ({ choices: [{ delta: {}, finish_reason: reason }] });
  const completion = (reason?: string) =>
    JSON.stringify({
      choices: [{ message: { content: '', tool_calls: [{ id: 'w', function: { name: 'fs__write_file', arguments: args } }] }, finish_reason: reason }],
    });
  const json = 'application/json';
  const malformed = { function: { arguments: '{}' } };
  it.each([
    [
      'filtered SSE',
      sse(
        { choices: [{ delta: { content: 'PART', tool_calls: [malformed] } }] },
        finish('content_filter'),
        '[DONE]',
      ),
      undefined,
      'content_filtered',
    ],
    [
      'filtered JSON',
      JSON.stringify({
        choices: [{ message: { content: 'PART', tool_calls: [malformed] }, finish_reason: 'content_filter' }],
      }),
      json,
      'content_filtered',
    ],
    [
      'filtered text',
      sse({ choices: [{ delta: { content: 'PART' } }] }, finish('content_filter'), '[DONE]'),
      undefined,
      'content_filtered',
    ],
    [
      'unexpected text',
      JSON.stringify({ choices: [{ message: { content: 'PART' }, finish_reason: 'unexpected' }] }),
      json,
      'abnormal_end',
    ],
    [
      'unexpected call',
      sse({ choices: [{ delta: { content: 'PART' } }] }, delta, finish('unexpected'), '[DONE]'),
      undefined,
      'abnormal_end',
    ],
  ] as const)(
    'interrupts once and keeps partial text after restart: %s',
    async (_label, body, type, stopReason) => {
      const made = await workspace([await reply('compatible', body, type), answer('NEVER')]);
      const run = await made.send();
      expect(made.ctx.requests).toHaveLength(1);
      expect(run).toMatchObject({ status: 'interrupted', stopReason });
      expect(made.ctx.driver.all('SELECT 1 FROM operation_journal')).toEqual([]);
      await made.ctx.restart();
      expect(await made.runs()).toMatchObject([{ status: 'interrupted', stopReason }]);
      expect((await made.messages()).at(-1)).toMatchObject({ status: 'incomplete', text: 'PART' });
    },
  );
  it.each(['content_filter', 'other'] as const)('does not retry a broken tail after %s', async (reason) => {
    const made = await workspace([
      () => [{ type: 'text_delta', text: 'PART' }, { type: 'stop', reason }, failure('CONNECTIVITY')],
      answer('NEVER'),
    ]);
    expect(await made.send()).toMatchObject({
      status: 'interrupted',
      stopReason: reason === 'other' ? 'abnormal_end' : 'content_filtered',
    });
    expect(made.ctx.requests).toHaveLength(1);
  });
  it.each([
    [sse({ choices: [{ delta: { tool_calls: [malformed] } }] }, finish('length'), '[DONE]'), undefined],
    [JSON.stringify({ choices: [{ message: { content: null }, finish_reason: 'length' }] }), json],
  ] as const)('counts an incomplete length response as a cut, not a retry (%#)', async (body, type) => {
    const step = await reply('compatible', body, type);
    const made = await workspace([step, step, step, answer('NEVER')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(made.ctx.requests).toHaveLength(3);
    expect(made.ctx.waits).toHaveLength(0);
    expect(made.ctx.driver.all('SELECT 1 FROM operation_journal')).toEqual([]);
  });

  it('honors an empty filtered body', async () => {
    const made = await workspace([
      await reply(
        'compatible',
        JSON.stringify({ choices: [{ message: { content: null }, finish_reason: 'content_filter' }] }),
        json,
      ),
    ]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'content_filtered' });
    expect(made.ctx.requests).toHaveLength(1);
  });

  const item = { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'w', name: 'fs__write_file', arguments: args } };
  const ended = (status: string, reason?: string) => ({
    type: `response.${status}`,
    response: { status, ...(reason === undefined ? {} : { incomplete_details: { reason } }) },
  });
  const block = [
    { type: 'message_start', message: { usage: { input_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'w', name: 'fs__write_file' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: args } },
    { type: 'content_block_stop', index: 0 },
  ];
  const stopped = (reason: string) => [{ type: 'message_delta', delta: { stop_reason: reason } }, { type: 'message_stop' }];


  it.each([
    ['openai', sse({ ...item, item: { ...item.item, name: '' } }, ended('incomplete', 'content_filter'))],
    [
      'anthropic',
      sse(
        block[0],
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'x' } },
        ...stopped('refusal'),
      ),
    ],
  ] as const)('gives filtering priority over a malformed %s call', async (kind, body) => {
    const made = await workspace([await reply(kind, body), answer('NEVER')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'content_filtered' });
    expect(made.ctx.requests).toHaveLength(1);
    expect(made.ctx.driver.all('SELECT 1 FROM operation_journal')).toEqual([]);
  });
  it.each([
    ['compatible: finished with tool_calls', 'compatible', sse(delta, finish('tool_calls'), '[DONE]')],
    ['compatible: finished with stop', 'compatible', sse(delta, finish('stop'), '[DONE]')],
    ['compatible: [DONE] without a finish reason', 'compatible', sse(delta, '[DONE]')],
    ['compatible: whole JSON body', 'compatible', completion('tool_calls'), json],
    ['compatible: whole JSON body with stop', 'compatible', completion('stop'), json],
    ['compatible: whole JSON body without a finish reason', 'compatible', completion(), json],
    ['openai: completed', 'openai', sse(item, ended('completed'))],
    ['anthropic: tool_use', 'anthropic', sse(...block, ...stopped('tool_use'))],
  ] as const)('runs the calls of a finished reply (%s)', async (_name, kind, body, type?: string) => {
    const made = await workspace([await reply(kind, body, type), answer('done')]);
    await made.send();
    expect(existsSync(join(made.folder, 'made.txt'))).toBe(true);
  });

  it.each([
    ['compatible: cut before any end', 'compatible', sse(delta)],
    ['compatible: length', 'compatible', sse(delta, finish('length'), '[DONE]')],
    ['compatible: content_filter', 'compatible', sse(delta, finish('content_filter'), '[DONE]')],
    ['compatible: a reason it does not know', 'compatible', sse(delta, finish('server_error'), '[DONE]')],
    ['openai: cut before its terminal event', 'openai', sse(item)],
    ['openai: [DONE] without a terminal event', 'openai', sse(item, '[DONE]')],
    ['openai: incomplete by length', 'openai', sse(item, ended('incomplete', 'max_output_tokens'))],
    ['openai: incomplete for another reason', 'openai', sse(item, ended('incomplete', 'other'))],
    ['anthropic: cut before message_stop', 'anthropic', sse(...block)],
    ['anthropic: max_tokens', 'anthropic', sse(...block, ...stopped('max_tokens'))],
    ['anthropic: refusal', 'anthropic', sse(...block, ...stopped('refusal'))],
    ['anthropic: context window exceeded', 'anthropic', sse(...block, ...stopped('model_context_window_exceeded'))],
    ['compatible JSON: length', 'compatible', completion('length'), json],
    ['compatible JSON: content_filter', 'compatible', completion('content_filter'), json],
    ['compatible JSON: a reason it does not know', 'compatible', completion('server_error'), json],
  ] as const)('runs nothing of an unfinished reply (%s)', async (_name, kind, body, type?: string) => {
    const step = await reply(kind, body, type);
    const made = await workspace([step, step, step, step, step]);
    await made.send();
    expect(existsSync(join(made.folder, 'made.txt'))).toBe(false);
  });

  it('leaves no effect for a reply without streaming that was cut by the output limit', async () => {
    const step = await reply('compatible', completion('length'), json);
    const made = await workspace([step, step, step]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(existsSync(join(made.folder, 'made.txt'))).toBe(false);
    expect(made.ctx.driver.all("SELECT 1 FROM operation_journal")).toEqual([]);
    expect(sent(made.ctx.requests[1]!)).toContain('not finished');
  });

  it.each([
    ['streamed', sse({ choices: [{ delta: { content: 'PARTIAL' } }] }, delta, finish('content_filter'), '[DONE]'), undefined],
    ['whole JSON body', completion('content_filter'), json],
  ])('stops at once when the reply was filtered (%s)', async (_name, body, type) => {
    const step = await reply('compatible', body, type);
    const made = await workspace([step, answer('NEVER')]);
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'content_filtered' });
    expect(made.ctx.requests).toHaveLength(1);
    expect(existsSync(join(made.folder, 'made.txt'))).toBe(false);
  });

  it.each([
    ['cut arguments', '{"path":"made.txt","content":'],
    ['arguments the tool does not accept', '{"nope":1}'],
  ])('runs nothing with %s in a finished reply without streaming', async (_name, bad) => {
    const body = JSON.stringify({
      choices: [{ message: { content: '', tool_calls: [{ id: 'w', function: { name: 'fs__write_file', arguments: bad } }] } }],
    });
    const made = await workspace([await reply('compatible', body, json), answer('done')]);
    await made.send();
    expect(existsSync(join(made.folder, 'made.txt'))).toBe(false);
  });
});

describe('R3.1 E5: Retry-After as a date, and waiting it out', () => {
  const NOW = Date.parse('2026-12-12T12:00:00Z');
  const seen = async (value: string): Promise<string | undefined> => {
    const inner: ProviderFetch = async () => ({ ok: false, status: 429, headers: { 'retry-after': value }, body: null, json: async () => ({}), text: async () => '' });
    const response = await withRetryAfterSeconds(inner, () => NOW)('http://127.0.0.1/', { method: 'POST', headers: {} });
    return response.headers?.['retry-after'];
  };

  it.each([
    ['30', '30'],
    ['Sat, 12 Dec 2026 12:00:30 GMT', '30'],
    ['Saturday, 12-Dec-26 12:00:30 GMT', '30'],
    ['Sat Dec 12 12:00:30 2026', '30'],
    ['Sat, 12 Dec 2026 11:00:00 GMT', '0'],
    ['Sun, 13 Dec 2026 12:00:00 GMT', '86400'],
    ['soon', 'soon'],
    ['2026-12-13', '2026-12-13'],
  ])('reads %s as %s', async (value, expected) => {
    expect(await seen(value)).toBe(expected);
  });

  it('gives the adapter a wait it understands', async () => {
    const inner: ProviderFetch = async () => ({ ok: false, status: 429, headers: { 'retry-after': 'Sat, 12 Dec 2026 12:10:00 GMT' }, body: null, json: async () => ({}), text: async () => '' });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'http://127.0.0.1:1/v1', fetchImpl: withRetryAfterSeconds(inner, () => NOW) });
    const request: ModelRequest = { model: 'm', messages: [{ role: 'user', parts: [{ type: 'text', text: 'go' }] }] };
    await expect(provider.stream(request, new AbortController().signal).next()).rejects.toMatchObject({ retryAfterMs: 600_000 });
  });

  it('does not continue a paused run before the time the provider asked for', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    try {
      const made = await workspace([fail('RATE_LIMITED', { retryAfterMs: 600_000 }), answer('after the wait')]);
      const run = await made.send();
      expect(run).toMatchObject({ status: 'interrupted', stopReason: 'provider_wait' });
      vi.setSystemTime(NOW + 599_000);
      await expect(made.resume(run.id)).rejects.toThrow(/wait/);
      expect(made.ctx.requests).toHaveLength(1);
      vi.setSystemTime(NOW + 600_000);
      expect((await made.resume(run.id)).status).toBe('completed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the asked wait when the retries are spent', async () => {
    const limited = fail('RATE_LIMITED', { retryAfterMs: 60_000 });
    const made = await workspace([limited, limited, limited, limited]);
    const run = await made.send();
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'provider_wait' });
    await expect(made.resume(run.id)).rejects.toThrow(/wait/);
  });
});

describe('R3.1 E5: a summary that was not finished', () => {
  const compactions = (made: Made) => made.ctx.driver.all<{ id: string }>('SELECT id FROM compactions', []);
  const history = async (summary: Step) => {
    const made = await workspace([answer('old '.repeat(500)), answer('older'), ...Array.from({ length: 12 }, (): Step => (request) => (request.tools === undefined ? summary(request) : [failure('CONTEXT_OVERFLOW')]))]);
    await made.send('first');
    await made.send('second');
    return made;
  };

  it.each([
    ['ends without saying why', [{ type: 'text_delta', text: '{"narrative":"HALF"}' }]],
    ['was cut by the output limit', [{ type: 'text_delta', text: '{"narrative":"HALF' }, { type: 'stop', reason: 'max_tokens' }]],
    ['was filtered', [{ type: 'text_delta', text: '{"narrative":"HALF"}' }, { type: 'stop', reason: 'content_filter' }]],
  ] as [string, ModelEvent[]][])('replaces nothing when it %s', async (_name, events) => {
    const made = await history(() => events);
    expect((await made.send('third')).status).not.toBe('completed');
    expect(compactions(made)).toEqual([]);
    expect((await answers(made)).join()).not.toContain('HALF');
  });

  it('makes no summary request past the inference fuse', async () => {
    const reads = Array.from({ length: 499 }, (_, index) => read(index + 1));
    const made = await workspace([...reads, fail('CONTEXT_OVERFLOW')], { summary: '{"narrative":"SUMMARY"}' });
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'round_fuse' });
    expect(made.ctx.requests).toHaveLength(500);
  }, 60_000);
});

it.each(['content_filter', 'other'] as const)('interrupts %s even without a tool offer', async (reason) => {
  const made = await workspace([() => [{ type: 'text_delta', text: 'PART' }, { type: 'stop', reason }]]);
  await made.revoke();
  expect(await made.send()).toMatchObject({
    status: 'interrupted',
    stopReason: reason === 'other' ? 'abnormal_end' : 'content_filtered',
  });
  expect(made.ctx.requests).toHaveLength(1);
  expect(folderTools(made.ctx.requests[0]!)).toEqual([]);
});

describe('E8.1: revoked request data', () => {
  it.each(['openai', 'anthropic'] as const)('withholds all derived fields for %s', async (providerKind) => {
    const made = await workspace(
      [
        read(1),
        () => [
          { type: 'text_delta', text: 'TEXT_MARK' },
          ...useTool('ID_MARK', 'NAME_MARK', { path: 'ARG_MARK' }),
        ],
        answer('END_MARK'),
        answer('next'),
      ],
      { providerKind },
    );
    await made.send();
    expect(sent(made.ctx.requests.at(-1)!)).toContain('NAME_MARK');
    await made.revoke();
    await made.send('next');
    const last = sent(made.ctx.requests.at(-1)!);
    for (const marker of ['FILE-SECRET', 'ID_MARK', 'NAME_MARK', 'ARG_MARK', 'TEXT_MARK', 'END_MARK'])
      expect(last).not.toContain(marker);
  });
  it('drops a preamble-dependent continuation after revocation', async () => {
    const made = await workspace([cut('PATH_FRAGMENT'), answer('NEVER')]);
    made.ctx.services.bus.on('run.delta', (event) => {
      if (event.payload.text === 'PATH_FRAGMENT') void made.revoke();
    });
    expect(await made.send()).toMatchObject({ status: 'interrupted', stopReason: 'output_truncated' });
    expect(made.ctx.requests).toHaveLength(1);
  });

  it('redacts derived metadata before summarizing', async () => {
    const made = await workspace([
      read(1),
      () => useTool('ID_MARK', 'NAME_MARK', { path: 'ARG_MARK' }),
      answer('END_MARK'),
      answer('two'),
      answer('{"narrative":"safe"}'),
    ]);
    await made.send('old '.repeat(500));
    await made.send('second');
    await made.revoke();
    const before = made.ctx.requests.length;
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    expect(made.ctx.requests.length).toBeGreaterThan(before);
    for (const request of made.ctx.requests.slice(before))
      expect(sent(request)).not.toMatch(/FILE-SECRET|ID_MARK|NAME_MARK|ARG_MARK|END_MARK/);
  });

  it('rejects a stale summary when a grant is lost during overflow recovery', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const made = await workspace(
      [
        answer('old '.repeat(500)),
        answer('older'),
        fail('CONTEXT_OVERFLOW'),
        () => {
          void revoke();
          return say('{"narrative":"NO_LONGER_ALLOWED"}');
        },
        answer('NEVER'),
      ],
      { contextWindow: 16000 },
    );
    revoke = made.revoke;
    await made.send('first');
    await made.send('second');
    expect(await made.send('third')).toMatchObject({ status: 'interrupted', stopReason: 'context_overflow' });
    expect(made.ctx.requests).toHaveLength(4);
    expect(made.ctx.requests.at(-1)!.tools).toBeUndefined();
    expect(made.ctx.driver.all('SELECT 1 FROM compactions')).toEqual([]);
  });

  it('refreshes the remaining paths during a retry', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const made = await workspace([fail(), answer('after')], { sleep: async () => void (await revoke()) });
    const second = tempDir();
    await made.ctx.addFolder(made.project.id, second);
    revoke = made.revoke;
    await made.send();
    const [before, after] = made.ctx.requests;
    expect(before!.messages[0]).toMatchObject({
      role: 'system',
      parts: [{ text: expect.stringContaining(basename(made.folder)) }],
    });
    expect(after!.messages[0]).toMatchObject({
      role: 'system',
      parts: [{ text: expect.stringContaining(basename(second)) }],
    });
    expect(after!.messages[0]!.parts[0]).toMatchObject({
      text: expect.not.stringContaining(basename(made.folder)),
    });
    expect(after!.tools?.length).toBeGreaterThan(0);
  });
  it('refreshes the Anthropic representation after a retry loses the last grant', async () => {
    let revoke: () => Promise<unknown> = async () => undefined;
    const made = await workspace([read(1), fail(), answer('ok')], {
      providerKind: 'anthropic',
      sleep: async () => void (await revoke()),
    });
    revoke = made.revoke;
    await made.send();
    const last = made.ctx.requests.at(-1)!;
    expect(folderTools(last)).toEqual([]);
    // With the app's own tools on offer the pair stays a tool block, holding only the host's placeholder.
    expect(last.messages.flatMap((m) => m.parts).flatMap((part) => (part.type === 'tool_call' ? [[part.name, part.arguments]] : []))).toEqual([['omitted_tool', '{}']]);
    expect(sent(last)).not.toContain('fs__read_file');
  });
  it('tracks a reply based only on the folder preamble', async () => {
    const made = await workspace([answer('PATH_DERIVED'), answer('next')]);
    await made.send();
    await made.revoke();
    await made.send('next');
    expect(sent(made.ctx.requests.at(-1)!)).not.toContain('PATH_DERIVED');
  });
});
