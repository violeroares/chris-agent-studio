import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DomainError, type MessageDTO, type ModelEvent, type RunDTO, type ToolDefinition } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** Cancelling and closing the app without ever claiming more than what was stored. */

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

async function workspace(script: Step[], extra: Parameters<typeof setup>[0] = {}) {
  const folder = tempDir();
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  const send = async (text = 'go'): Promise<string> =>
    (await ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text, modelRef: ctx.modelRef })).runId;
  const run = async (runId: string): Promise<RunDTO> =>
    (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: made.thread.id })).runs.find((entry) => entry.id === runId)!;
  return { folder, ctx, send, run, ...made };
}

const write: Step = () => useTool('w', 'fs__write_file', { path: 'out.txt', content: 'LATE' });
const never: Step = () => say('never');
const connectionLost = () => new DomainError('CONNECTIVITY', 'connection lost', { retryable: true }) as unknown as ModelEvent;

/** Makes `fs.write_file` ignore cancellation and finish only when released. */
function stubbornWrite(ctx: Ctx, extra: Partial<ToolDefinition> = {}) {
  const host = (ctx.services.runtime as unknown as { tools: { tools: Map<string, ToolDefinition> } }).tools;
  const real = host.tools.get('fs.write_file')!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const state = { started: false };
  host.tools.set('fs.write_file', {
    ...real,
    ...extra,
    execute: async (prepared, context) => {
      state.started = true;
      await gate;
      return real.execute(prepared, { ...context, signal: new AbortController().signal });
    },
  });
  return { release, state };
}

/** Writes fail while `broken` says so, as a locked or closed database would. */
function breakWrites(ctx: Ctx, broken: (sql: string) => boolean): () => void {
  const original = ctx.driver.run.bind(ctx.driver);
  ctx.driver.run = ((sql: string, params?: readonly unknown[]) => {
    if (broken(sql)) throw new Error('database is locked');
    return original(sql, params as never);
  }) as typeof ctx.driver.run;
  return () => {
    ctx.driver.run = original;
  };
}

/** The app closing: storage stops taking writes, then whatever is still running is stopped. */
async function close(ctx: Ctx): Promise<() => void> {
  let restore = (): void => undefined;
  await ctx.services.shutdown(() => {
    const { run, get, all } = ctx.driver;
    const closed = (): never => {
      throw new Error('The database connection is not open');
    };
    Object.assign(ctx.driver, { run: closed, get: closed, all: closed });
    restore = () => Object.assign(ctx.driver, { run, get, all });
  });
  return () => restore();
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('R3.1 hardening: a cancellation that could not be saved', () => {
  it('is saved later, so a closed app does not offer to continue it', async () => {
    const made = await workspace([write, never], { cancelGraceMs: 60_000, cancelRetryMs: 20 });
    const tool = stubbornWrite(made.ctx);
    const runId = await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    const restore = breakWrites(made.ctx, (sql) => sql.includes('stop_reason'));
    await made.ctx.call('run.cancel', { runId });
    restore();
    await pause(80);
    await made.ctx.restart();
    expect((await made.run(runId)).status).toBe('cancelled');
    tool.release();
  });

  it('is saved on closing when storage comes back only then', async () => {
    const made = await workspace([write, never], { cancelGraceMs: 60_000, cancelRetryMs: 60_000 });
    const tool = stubbornWrite(made.ctx);
    const runId = await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    const restore = breakWrites(made.ctx, (sql) => sql.includes('stop_reason'));
    await made.ctx.call('run.cancel', { runId });
    restore();
    (await close(made.ctx))();
    await made.ctx.restart();
    expect((await made.run(runId)).status).toBe('cancelled');
    tool.release();
  });

  it('remembers it even when nothing about the run could be stored at the time', async () => {
    const made = await workspace([() => [connectionLost()], never], {
      cancelRetryMs: 20,
      sleep: (): Promise<void> => new Promise<void>(() => undefined),
    });
    const runId = await made.send();
    await expect.poll(() => made.ctx.waits.length).toBe(1);
    const restore = breakWrites(made.ctx, (sql) => /UPDATE\s+runs/i.test(sql));
    await made.ctx.call('run.cancel', { runId });
    expect((await made.run(runId)).status).toBe('streaming');
    restore();
    // Once the store takes it, the conversation is free again without restarting.
    await expect.poll(async () => (await made.run(runId)).status).toBe('cancelled');
    await made.ctx.restart();
    expect((await made.run(runId)).status).toBe('cancelled');
  });
});

describe('R3.1 hardening: closing with work in progress', () => {
  it('keeps the partial answer and leaves the run to be continued', async () => {
    const made = await workspace([write, never]);
    const tool = stubbornWrite(made.ctx);
    made.ctx.script.splice(0, 1, () => [{ type: 'text_delta', text: 'half an answer' }, ...write({} as never)]);
    const runId = await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    (await close(made.ctx))();
    tool.release();
    await made.ctx.restart();
    expect(await made.run(runId)).toMatchObject({ status: 'interrupted', stopReason: 'app_restart' });
    const { messages } = await made.ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId: made.thread.id });
    expect(messages.at(-1)).toMatchObject({ text: 'half an answer', status: 'incomplete' });
  });

  it('records no result for an operation still running, which stays uncertain and is not repeated', async () => {
    const made = await workspace([write, never]);
    const tool = stubbornWrite(made.ctx);
    const runId = await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    const restore = await close(made.ctx);
    tool.release();
    await expect.poll(() => existsSync(join(made.folder, 'out.txt'))).toBe(true);
    await pause(50);
    restore();
    await made.ctx.restart();
    const { entries } = await made.ctx.call<{ entries: unknown[] }>('journal.list', { uncertainOnly: true });
    // The write happened; the app cannot know it, so it does not say either way.
    expect((await made.ctx.toolCalls(made.thread.id))[0]!.status).not.toBe('running');
    expect(entries.length + (await made.ctx.toolCalls(made.thread.id)).filter((call) => call.status === 'succeeded').length).toBe(1);
    expect(made.ctx.requests).toHaveLength(1);
    expect((await made.run(runId)).status).toBe('interrupted');
  });

  it('closes with an approval still waiting, without an uncaught failure', async () => {
    const folder = tempDir();
    const ctx = await setup({ script: [write, never] });
    const made = await ctx.project(folder, 'write');
    const asked: unknown[] = [];
    ctx.services.bus.on('approval.requested', (event) => asked.push(event.payload));
    await ctx.call('chat.send', { threadId: made.thread.id, text: 'go', modelRef: ctx.modelRef });
    await expect.poll(() => asked.length).toBe(1);
    const restore = await close(ctx);
    await pause(50);
    restore();
    await ctx.restart();
    expect(existsSync(join(folder, 'out.txt'))).toBe(false);
  });

  it('keeps the partial answer of a cancellation that was still waiting', async () => {
    const made = await workspace([() => [{ type: 'text_delta', text: 'said before' }, ...write({} as never)], never], { cancelGraceMs: 60_000 });
    const tool = stubbornWrite(made.ctx);
    const runId = await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    await made.ctx.call('run.cancel', { runId });
    (await close(made.ctx))();
    tool.release();
    await made.ctx.restart();
    expect((await made.run(runId)).status).toBe('cancelled');
    const { messages } = await made.ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId: made.thread.id });
    expect(messages.at(-1)).toMatchObject({ text: 'said before', status: 'cancelled' });
  });

  it('ends a retry wait without trying again', async () => {
    const made = await workspace([() => [connectionLost()], never], {
      sleep: (): Promise<void> => new Promise<void>(() => undefined),
    });
    const runId = await made.send();
    await expect.poll(() => made.ctx.waits.length).toBe(1);
    (await close(made.ctx))();
    await pause(30);
    await made.ctx.restart();
    expect(await made.run(runId)).toMatchObject({ status: 'interrupted', stopReason: 'app_restart' });
    expect(made.ctx.requests).toHaveLength(1);
  });

  it('keeps the uncertain operation in view after its conversation is deleted', async () => {
    const made = await workspace([write, never]);
    const tool = stubbornWrite(made.ctx);
    await made.send();
    await expect.poll(() => tool.state.started).toBe(true);
    (await close(made.ctx))();
    // The file is neither as before nor as asked: the next start cannot tell what happened.
    writeFileSync(join(made.folder, 'out.txt'), 'SOMETHING ELSE');
    await made.ctx.restart();
    const uncertain = async (): Promise<number> =>
      (await made.ctx.call<{ entries: unknown[] }>('journal.list', { uncertainOnly: true, threadId: made.thread.id })).entries.length;
    expect(await uncertain()).toBe(1);
    await made.ctx.call('threads.delete', { threadId: made.thread.id });
    expect(await uncertain()).toBe(1);
    tool.release();
  });
});

describe('R3.1 hardening: a summary cut at its output limit (PV-28)', () => {
  const answer = (text: string): Step => () => say(text);
  const overflow: Step = () => [new DomainError('CONTEXT_OVERFLOW', 'too long') as unknown as ModelEvent];
  const truncated: Step = () => [{ type: 'text_delta', text: '{"narrative":"HALF' }, { type: 'stop', reason: 'max_tokens' }];
  const summary = answer('{"narrative":"SHORT-SUMMARY"}');
  const start = async (script: Step[]) => {
    const made = await workspace([answer('old '.repeat(500)), answer('older'), ...script]);
    const settle = async (text: string): Promise<RunDTO> => made.ctx.runUntilSettled(made.thread.id, text);
    await settle('first');
    await settle('second');
    return { ...made, settle };
  };
  const stored = (made: { ctx: Ctx }): string =>
    made.ctx.driver.all<{ summary_json: string }>('SELECT summary_json FROM compactions').map((row) => row.summary_json).join();

  it('asks once more for a shorter one and goes on', async () => {
    const made = await start([overflow, truncated, summary, answer('ok'), answer('spare')]);
    expect((await made.settle('third')).status).toBe('completed');
    expect(stored(made)).toContain('SHORT-SUMMARY');
    expect(stored(made)).not.toContain('HALF');
    expect(JSON.stringify(made.ctx.requests.at(-2)!.messages)).toContain('was cut off');
  });

  it('pauses the run, keeping the history, when it is cut again; continuing works', async () => {
    const made = await start([overflow, truncated, truncated]);
    const before = made.ctx.requests.length;
    const run = await made.settle('third');
    // The request that overflowed, the summary and its one second try.
    expect(made.ctx.requests.length - before).toBe(3);
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'context_overflow' });
    expect(run.resumeBlocked).toBeUndefined();
    expect(stored(made)).toBe('');
    made.ctx.script.push(overflow, summary, answer('done'), answer('spare'));
    await made.ctx.call('run.resume', { runId: run.id });
    await expect.poll(async () => (await made.run(run.id)).status).toBe('completed');
  });
});
