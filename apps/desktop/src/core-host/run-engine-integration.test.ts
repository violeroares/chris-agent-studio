import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DomainError, type ApprovalDTO, type ModelRequest, type RunDTO, type ToolDefinition } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;
const wait = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 3000; i += 1) {
    if (await condition()) return;
    await wait();
  }
  throw new Error('condition not reached');
}
const runsOf = async (ctx: Ctx, threadId: string): Promise<RunDTO[]> =>
  (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId })).runs;
const runById = async (ctx: Ctx, threadId: string, runId: string): Promise<RunDTO> =>
  (await runsOf(ctx, threadId)).find((run) => run.id === runId)!;
async function settle(ctx: Ctx, threadId: string, runId: string): Promise<RunDTO> {
  await until(async () => !['queued', 'streaming'].includes((await runById(ctx, threadId, runId)).status));
  return runById(ctx, threadId, runId);
}

const lines = (count: number): string => Array.from({ length: count }, (_, i) => `line ${String(i + 1)}`).join('\n');
/** A turn that makes real progress: it reads a line nobody has read yet. */
const readLine = (line: number) => useTool(`r${String(line)}`, 'fs__read_file', { path: 'big.txt', startLine: line, maxLines: 1 });
const progress = (turns: number, from = 1): Step[] => Array.from({ length: turns }, (_, i) => () => readLine(from + i));
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
/** `over` is what the file holds now; overwriting requires saying so. */
const write = (content: string, path = 'out.txt', over?: string) => () =>
  useTool('w', 'fs__write_file', { path, content, ...(over === undefined ? {} : { expectedSha256: sha(over) }) });
/** Someone else changed the file in between: writing X again really does overwrite it. */
const writeXAgain = (folder: () => string) => () => {
  writeFileSync(join(folder(), 'out.txt'), 'Y');
  return write('X', 'out.txt', 'Y')();
};
/** A command that changes something and is neither a verification nor destructive. */
const APPEND = 'Add-Content -Path log.txt -Value x';
const command = (line: string) => () => useTool(`t${String((commands += 1))}`, 'terminal__run', { command: line });
let commands = 0;
const lastPayload = (request: ModelRequest): string => JSON.stringify(request.messages);

async function workspace(script: Step[], access: 'read' | 'write' = 'read', extra: Parameters<typeof setup>[0] = {}) {
  const folder = tempDir();
  writeFileSync(join(folder, 'big.txt'), lines(700));
  writeFileSync(join(folder, 'a.txt'), 'STATE');
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, access);
  return { folder, ctx, ...made };
}

describe('R3.1 E3: long runs', () => {
  it('completes the original incident: 25 inferences and 40 operations', async () => {
    let line = 0;
    const turn = (calls: number): Step => () => [
      ...Array.from({ length: calls }, () => readLine((line += 1))[0]!),
      { type: 'stop', reason: 'tool_use' },
    ];
    const { ctx, thread } = await workspace([...Array.from({ length: 16 }, () => turn(2)), ...Array.from({ length: 8 }, () => turn(1)), () => say('done')]);
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run.status).toBe('completed');
    expect(ctx.requests).toHaveLength(25);
    expect((await ctx.toolCalls(thread.id)).filter((call) => call.status === 'succeeded')).toHaveLength(40);
  }, 60_000);

  it('finishes 200 inferences of real progress without intervention', async () => {
    const { ctx, thread } = await workspace([...progress(199), () => say('done')]);
    ctx.answerApprovals('allow_once');
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    expect((await settle(ctx, thread.id, runId)).status).toBe('completed');
    expect(ctx.requests).toHaveLength(200);
  }, 90_000);

  it('allows exactly 500 inferences, pauses before the next one and continues on request', async () => {
    const { ctx, thread } = await workspace([...progress(500), () => say('after continuing')]);
    ctx.answerApprovals('allow_once');
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    const paused = await settle(ctx, thread.id, runId);
    expect(paused).toMatchObject({ status: 'interrupted', stopReason: 'round_fuse', error: null });
    expect(paused.resumeBlocked).toBeUndefined();
    expect(ctx.requests).toHaveLength(500);
    const calls = await ctx.toolCalls(thread.id);
    expect(calls).toHaveLength(500);
    expect(calls.every((call) => call.status === 'succeeded')).toBe(true);

    await ctx.call('run.resume', { runId });
    expect((await settle(ctx, thread.id, runId)).status).toBe('completed');
    expect(ctx.requests).toHaveLength(501);
    expect(lastPayload(ctx.requests.at(-1)!)).toContain('line 500');
  }, 240_000);

  it('completes when the 500th inference is the answer', async () => {
    const { ctx, thread } = await workspace([...progress(499), () => say('done')]);
    ctx.answerApprovals('allow_once');
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    expect((await settle(ctx, thread.id, runId)).status).toBe('completed');
  }, 240_000);
});

describe('R3.1 E3: what counts towards the fuse', () => {
  it('counts the failed attempt and the summary, so the retry after them can be what it stops', async () => {
    let turns = 0;
    let summaries = 0;
    let overflowed = false;
    let mainRequests = 0;
    const step: Step = (request) => {
      if (request.tools === undefined) {
        summaries += 1;
        return say('{"narrative":"short"}');
      }
      mainRequests += 1;
      if (turns === 3 && !overflowed) {
        overflowed = true;
        throw new DomainError('CONTEXT_OVERFLOW', 'too long');
      }
      turns += 1;
      return turns <= 3 ? readLine(turns) : say('done');
    };
    const { ctx, thread } = await workspace(Array.from({ length: 20 }, () => step));
    ctx.answerApprovals('allow_once');
    // Stand where 496 calls had already been made.
    ctx.services.bus.on('run.created', (event) => {
      const runtime = ctx.services.runtime as unknown as { activeRuns: Map<string, { spent: number }> };
      runtime.activeRuns.get(event.payload.runId)!.spent = 495;
    });
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'round_fuse' });
    // 3 turns, the rejected one and the summary make 500; the retry would have been the 501st.
    expect([mainRequests, summaries]).toEqual([4, 1]);
  });
});

describe('R3.1 E3: loops', () => {
  const readA = () => useTool('c', 'fs__read_file', { path: 'a.txt' });

  it('warns at the third identical result and pauses at the fifth, keeping the work', async () => {
    const { ctx, thread } = await workspace(Array.from({ length: 5 }, () => readA));
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'loop_detected', stopDetail: 'fs.read_file' });
    expect(ctx.requests).toHaveLength(5);
    expect(lastPayload(ctx.requests[2]!)).not.toContain('Application note: you have');
    expect(lastPayload(ctx.requests[3]!)).toContain('Application note: you have');
    expect(await ctx.toolCalls(thread.id)).toHaveLength(5);
  });

  it('records the calls left in the turn when it pauses, without running them', async () => {
    const five = () => [...Array.from({ length: 5 }, () => readA()[0]!), readLine(1)[0]!, { type: 'stop' as const, reason: 'tool_use' as const }];
    const { ctx, thread } = await workspace([five]);
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run.stopReason).toBe('loop_detected');
    expect((await ctx.toolCalls(thread.id)).map((call) => call.status).sort()).toEqual(['not_executed', ...Array.from({ length: 5 }, () => 'succeeded')]);
  });

  it('counts repetitions spread across turns (A, B, A, B)', async () => {
    const readB = () => readLine(1);
    const { ctx, thread } = await workspace(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? readA : readB)));
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    expect(run.stopReason).toBe('loop_detected');
    expect(ctx.requests.length).toBeLessThanOrEqual(10);
  });

  it('does not count a reread after a change, nor a rerun after a fix', async () => {
    const script: Step[] = [];
    for (let i = 0; i < 6; i += 1) script.push(readA, write(`v${String(i)}`, 'a.txt', i === 0 ? 'STATE' : `v${String(i - 1)}`));
    script.push(() => say('done'));
    const { ctx, thread } = await workspace(script, 'write');
    ctx.answerApprovals('allow_once');
    expect((await ctx.runUntilSettled(thread.id, 'go')).status).toBe('completed');
  });

  it('does not count polling whose result changes', async () => {
    const folderScript: Step[] = [];
    const { ctx, thread, folder } = await workspace(folderScript);
    for (let i = 0; i < 6; i += 1) {
      folderScript.push(() => {
        writeFileSync(join(folder, 'a.txt'), `progress ${String(i)}`);
        return readA();
      });
    }
    folderScript.push(() => say('done'));
    ctx.script.push(...folderScript);
    ctx.answerApprovals('allow_once');
    expect((await ctx.runUntilSettled(thread.id, 'go')).status).toBe('completed');
  });
});

describe('R3.1 E3: repeating operations with effects', () => {
  const warnings = (approvals: ApprovalDTO[]): string[][] => approvals.map((approval) => approval.view.warnings.filter((w) => w.startsWith('repeat_')));

  async function ruled(script: Step[]) {
    const made = await workspace(script, 'write');
    const approvals = made.ctx.answerApprovals('allow_always');
    return { ...made, approvals };
  }

  it('writes over a file that changed since, in the same run, without calling it a repetition', async () => {
    let dir = '';
    const { ctx, folder, thread, approvals } = await ruled([write('X'), write('other', 'b.txt'), writeXAgain(() => dir), () => say('done')]);
    dir = folder;
    expect((await ctx.runUntilSettled(thread.id, 'go')).status).toBe('completed');
    // The first write creates the rule, which covers the other two: each was checked against the file.
    expect(warnings(approvals)).toEqual([[]]);
  });

  it('does not ask extra for a new request after a completed one', async () => {
    const { ctx, thread, approvals } = await ruled([write('X'), () => say('done'), write('X', 'out.txt', 'X'), () => say('done')]);
    await ctx.runUntilSettled(thread.id, 'write X');
    await ctx.runUntilSettled(thread.id, 'now write X once more, please');
    expect(approvals).toHaveLength(1);
  });

  it('asks nothing for a write that leaves the file as it already is', async () => {
    const { ctx, thread, approvals } = await ruled([write('X'), write('X', 'out.txt', 'X'), () => say('done')]);
    await ctx.runUntilSettled(thread.id, 'write X');
    expect(approvals).toHaveLength(1);
  });

  it('asks when the same request is sent again', async () => {
    const { ctx, thread, approvals } = await ruled([command(APPEND), () => say('done'), command(APPEND), () => say('done')]);
    await ctx.runUntilSettled(thread.id, 'write X');
    await ctx.runUntilSettled(thread.id, 'write X');
    expect(warnings(approvals)).toEqual([[], ['repeat_done']]);
  });

  it('asks about an uncertain operation of an earlier run, also after a restart, and a denial stays a denial', async () => {
    const { ctx, thread } = await ruled([command(APPEND), () => say('done')]);
    await ctx.runUntilSettled(thread.id, 'first');
    ctx.driver.run("DELETE FROM operation_journal WHERE phase = 'outcome'");
    await ctx.restart();
    const approvals = ctx.answerApprovals('deny');
    ctx.script.push(command(APPEND), () => say('ok'));
    await ctx.runUntilSettled(thread.id, 'something else');
    expect(warnings(approvals)).toEqual([['repeat_uncertain']]);
    expect((await ctx.toolCalls(thread.id)).at(-1)).toMatchObject({ status: 'denied', errorCode: 'USER_DENIED' });
  });

  it('still knows after the history was compacted away', async () => {
    const { ctx, thread, approvals } = await ruled([command(APPEND), () => say('done')]);
    await ctx.runUntilSettled(thread.id, 'write X');
    ctx.driver.run('DELETE FROM run_entries');
    ctx.script.push(command(APPEND), () => say('done'));
    await ctx.runUntilSettled(thread.id, 'write X');
    expect(warnings(approvals)).toEqual([[], ['repeat_done']]);
  });
});

/** Makes `fs.write_file` ignore cancellation and finish only when released. */
function stubbornWrite(ctx: Ctx) {
  const host = (ctx.services.runtime as unknown as { tools: { tools: Map<string, ToolDefinition> } }).tools;
  const real = host.tools.get('fs.write_file')!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const state = { started: false };
  host.tools.set('fs.write_file', {
    ...real,
    execute: async (prepared, context) => {
      state.started = true;
      await gate;
      return real.execute(prepared, { ...context, signal: new AbortController().signal });
    },
  });
  return { release, state };
}

describe('R3.1 E3: cancellation', () => {
  it('keeps the conversation busy while the operation is still finishing, and records its result', async () => {
    const { ctx, thread, folder } = await workspace([write('LATE'), () => say('never')], 'write');
    ctx.answerApprovals('allow_once');
    const tool = stubbornWrite(ctx);
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    await until(() => tool.state.started);
    expect(await ctx.call('run.cancel', { runId })).toMatchObject({ status: 'streaming', cancelling: true });
    await expect(ctx.call('chat.send', { threadId: thread.id, text: 'next', modelRef: ctx.modelRef })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(ctx.call('run.resume', { runId })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    tool.release();
    expect((await settle(ctx, thread.id, runId)).status).toBe('cancelled');
    expect(readFileSync(join(folder, 'out.txt'), 'utf8')).toBe('LATE');
    expect((await ctx.toolCalls(thread.id))[0]!.status).toBe('succeeded');
    expect(ctx.requests).toHaveLength(1);
  });

  it('gives up waiting after a while, says it is unconfirmed and stays blocked until the operation ends', async () => {
    const { ctx, thread, folder } = await workspace([write('LATE'), () => say('next answer')], 'write', { cancelGraceMs: 50 });
    ctx.answerApprovals('allow_once');
    const completed: unknown[] = [];
    ctx.services.bus.on('run.completed', (event) => completed.push(event.payload));
    const tool = stubbornWrite(ctx);
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    await until(() => tool.state.started);
    await ctx.call('run.cancel', { runId });
    expect((await settle(ctx, thread.id, runId)).status).toBe('cancelled');
    expect(completed.at(-1)).toMatchObject({ unconfirmed: true });
    // Never shown as stopped while it may still be writing.
    expect((await ctx.toolCalls(thread.id))[0]!.status).toBe('running');
    expect(existsSync(join(folder, 'out.txt'))).toBe(false);
    await expect(ctx.call('chat.send', { threadId: thread.id, text: 'next', modelRef: ctx.modelRef })).rejects.toMatchObject({
      details: { reason: 'operation_still_running' },
    });
    tool.release();
    await until(async () => (await ctx.toolCalls(thread.id))[0]!.status === 'succeeded');
    await wait(50);
    expect((await ctx.runUntilSettled(thread.id, 'next')).status).toBe('completed');
  });

  it('lets the conversation be deleted while the operation is still finishing', async () => {
    const { ctx, thread } = await workspace([write('LATE'), () => say('never')], 'write');
    ctx.answerApprovals('allow_once');
    const logged: unknown[] = [];
    ctx.services.bus.on('run.failed', (event) => logged.push(event.payload));
    const tool = stubbornWrite(ctx);
    await ctx.call('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    await until(() => tool.state.started);
    await ctx.call('threads.delete', { threadId: thread.id });
    tool.release();
    await wait(100);
    expect(logged).toEqual([]);
    expect(ctx.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM run_entries')!.n).toBe(0);
    expect(ctx.requests).toHaveLength(1);
  });

  it('takes a new message right after cancelling a run that was not executing anything', async () => {
    const { ctx, thread } = await workspace([write('X')], 'write');
    const asked: ApprovalDTO[] = [];
    ctx.services.bus.on('approval.requested', (event) => asked.push(event.payload));
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    await until(() => asked.length === 1);
    expect(await ctx.call('run.cancel', { runId })).toMatchObject({ status: 'cancelled' });
    ctx.script.push(() => say('next'));
    expect((await ctx.runUntilSettled(thread.id, 'next')).status).toBe('completed');
  });
});

describe('R3.1 E3: resuming and permissions', () => {
  it('does not resume while an operation of the run has no settled outcome', async () => {
    const { ctx, thread } = await workspace([write('X'), () => say('done')], 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    ctx.driver.run("UPDATE runs SET status = 'interrupted', stop_reason = 'persistence_error' WHERE id = ?", [run.id]);
    ctx.driver.run("UPDATE tool_calls SET status = 'running' WHERE run_id = ?", [run.id]);
    expect((await runById(ctx, thread.id, run.id)).resumeBlocked).toBe('unreconciled');
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toMatchObject({ details: { reason: 'unreconciled' } });
  });

  it('does not resume while an uncertain operation is unresolved', async () => {
    const { ctx, thread } = await workspace([write('X'), () => say('done')], 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    ctx.driver.run("UPDATE runs SET status = 'interrupted' WHERE id = ?", [run.id]);
    ctx.driver.run("DELETE FROM operation_journal WHERE phase = 'outcome'");
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toMatchObject({ details: { reason: 'uncertain' } });
  });

  it('omits, in the very next request, what was read with a tool group the agent just lost', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'a.txt'), 'SECRET-CONTENT');
    const script: Step[] = [];
    const ctx = await setup({ script });
    const { thread } = await ctx.project(folder, 'read');
    const { agent } = await ctx.call<{ agent: { id: string } }>('agents.create', { name: 'r', role: '', instructions: '' });
    await ctx.call('threads.assign', { threadId: thread.id, agentId: agent.id });
    let seen = '';
    ctx.script.push(
      () => useTool('c', 'fs__read_file', { path: 'a.txt' }),
      (request) => {
        seen = lastPayload(request);
        return say('ok');
      },
      (request) => {
        seen = lastPayload(request);
        return say('ok');
      },
    );
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'go');
    expect(seen).toContain('SECRET-CONTENT');
    await ctx.call('agents.update', { agentId: agent.id, name: 'r', role: '', instructions: '', toolPolicy: { files: false, terminal: true } });
    await ctx.runUntilSettled(thread.id, 'again');
    expect(seen).not.toContain('SECRET-CONTENT');
  });
});

describe('R3.1 E3 closure: cancellations without confirmation', () => {
  type Listed = { unconfirmed: { runId: string; stillRunning: boolean }[] };
  const listed = async (ctx: Ctx, threadId: string) => (await ctx.call<Listed>('messages.list', { threadId })).unconfirmed;

  async function started(cancelGraceMs?: number) {
    const made = await workspace([write('LATE'), () => say('next')], 'write', cancelGraceMs === undefined ? {} : { cancelGraceMs });
    made.ctx.answerApprovals('allow_once');
    const tool = stubbornWrite(made.ctx);
    const { runId } = await made.ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text: 'go', modelRef: made.ctx.modelRef });
    await until(() => tool.state.started);
    return { ...made, tool, runId };
  }

  it('keeps saying so after a reload, until the operation really ends', async () => {
    const { ctx, thread, tool, runId } = await started(20);
    await ctx.call('run.cancel', { runId });
    await settle(ctx, thread.id, runId);
    expect(await listed(ctx, thread.id)).toEqual([{ runId, stillRunning: true }]);
    tool.release();
    await until(async () => (await listed(ctx, thread.id)).length === 0);
    expect((await runById(ctx, thread.id, runId)).stopReason).toBeUndefined();
  });

  it('keeps a cancellation that the app was closed in the middle of, and never offers to continue it', async () => {
    const { ctx, thread, runId } = await started();
    await ctx.call('run.cancel', { runId });
    await ctx.restart();
    expect(await runById(ctx, thread.id, runId)).toMatchObject({ status: 'cancelled', stopReason: 'cancel_unconfirmed' });
    expect(await listed(ctx, thread.id)).toEqual([{ runId, stillRunning: false }]);
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('running');
    await expect(ctx.call('run.resume', { runId })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('is an ordinary interruption when the app closes without the user having cancelled', async () => {
    const { ctx, thread, runId } = await started();
    await ctx.restart();
    expect(await runById(ctx, thread.id, runId)).toMatchObject({ status: 'interrupted', stopReason: 'app_restart' });
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('running');
  });

  it('leaves no mark on a cancellation that was confirmed', async () => {
    const { ctx, thread, tool, runId } = await started();
    await ctx.call('run.cancel', { runId });
    tool.release();
    expect((await settle(ctx, thread.id, runId)).stopReason).toBeUndefined();
  });

  it('after a restart takes messages again, but still warns until there is a newer run', async () => {
    const { ctx, thread, runId } = await started(20);
    await ctx.call('run.cancel', { runId });
    await settle(ctx, thread.id, runId);
    await ctx.restart();
    expect(await listed(ctx, thread.id)).toEqual([{ runId, stillRunning: false }]);
    ctx.script.length = 0;
    ctx.script.push(() => say('next'));
    await ctx.runUntilSettled(thread.id, 'next');
    expect(await listed(ctx, thread.id)).toEqual([]);
  });
});

describe('R3.1 E3 closure: continuing is not offered when it would be refused', () => {
  it('says so for a run with later messages or from another project', async () => {
    const { ctx, thread } = await workspace([write('X'), () => say('done'), () => say('later')], 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    await ctx.runUntilSettled(thread.id, 'more');
    ctx.driver.run("UPDATE runs SET status = 'interrupted' WHERE id = ?", [run.id]);
    expect((await runById(ctx, thread.id, run.id)).resumeBlocked).toBe('superseded');
    ctx.driver.run('DELETE FROM messages WHERE thread_id = ? AND id > (SELECT trigger_message_id FROM runs WHERE id = ?)', [thread.id, run.id]);
    const { project: other } = await ctx.call<{ project: { id: string } }>('projects.create', { name: 'other' });
    await ctx.call('threads.assign', { threadId: thread.id, projectId: other.id });
    expect((await runById(ctx, thread.id, run.id)).resumeBlocked).toBe('scope_changed');
  });
});

describe('R3.1 E3 closure: resuming after a storage failure', () => {
  async function failedSaving() {
    const made = await workspace([write('X'), () => say('done')], 'write');
    made.ctx.answerApprovals('allow_once');
    made.ctx.driver.exec("CREATE TRIGGER fail_result BEFORE INSERT ON run_entries WHEN NEW.kind = 'tool_result' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const run = await made.ctx.runUntilSettled(made.thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'persistence_error' });
    return { ...made, run };
  }

  it.each([
    ['mark_done', 'marked as done'],
    ['dismiss', 'dismissed'],
  ] as const)('reports %s after restart without inventing a result', async (action, label) => {
    const { ctx, thread, run, folder } = await failedSaving();
    // The file no longer proves what the interrupted operation did.
    writeFileSync(join(folder, 'out.txt'), 'changed');
    ctx.driver.exec('DROP TRIGGER fail_result');
    await ctx.restart();
    expect((await runById(ctx, thread.id, run.id)).resumeBlocked).toBe('uncertain');
    const { entries } = await ctx.call<{ entries: { id: string }[] }>('journal.list', {
      threadId: thread.id,
      uncertainOnly: true,
    });
    await ctx.call('journal.resolve', { entryId: entries[0]!.id, action });
    await ctx.restart();
    await ctx.call('run.resume', { runId: run.id });
    expect((await settle(ctx, thread.id, run.id)).status).toBe('completed');
    const request = lastPayload(ctx.requests.at(-1)!);
    expect(request).toContain('outcome unknown, ' + label + ' by the user (not verified)');
    expect(request).not.toContain('- executed: fs.write_file');
    expect(await ctx.toolCalls(thread.id)).toHaveLength(1);
  });

  it('does not continue while storage still fails, and does once it recovered and was reconciled', async () => {
    const { ctx, thread, run } = await failedSaving();
    const sent = ctx.requests.length;
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toMatchObject({ details: { reason: 'unreconciled' } });
    await ctx.restart();
    // Still broken: the calls were reconciled, but their results cannot be written.
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toBeDefined();
    expect((await runById(ctx, thread.id, run.id)).status).toBe('interrupted');
    expect(ctx.requests).toHaveLength(sent);

    ctx.driver.exec('DROP TRIGGER fail_result');
    ctx.script.length = 0;
    ctx.script.push(() => say('continued'));
    await ctx.call('run.resume', { runId: run.id });
    expect((await settle(ctx, thread.id, run.id)).status).toBe('completed');
  });

  it('counts an uncertain operation however many newer ones the conversation has', async () => {
    const { ctx, thread } = await workspace([write('X'), () => say('done')], 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'go');
    ctx.driver.run("UPDATE runs SET status = 'interrupted' WHERE id = ?", [run.id]);
    ctx.driver.run("DELETE FROM operation_journal WHERE phase = 'outcome'");
    ctx.driver.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
       INSERT INTO operation_journal (id, run_id, tool_call_id, phase, tool_name, summary, operation_digest, idempotent, trust_level, checkpoint_id, canonical_json, at)
       SELECT 'jrn_01HF7YAT00FJTWARVS' || printf('%08d', i), run_id, 'tcl_01HF7YAT00FJTWARVS' || printf('%08d', i), phase, tool_name, summary, operation_digest, 1, trust_level, NULL, NULL, at + i
         FROM n, operation_journal WHERE phase = 'intent'`,
    );
    ctx.driver.run(
      `INSERT INTO operation_journal (id, run_id, tool_call_id, phase, tool_name, summary, operation_digest, idempotent, trust_level, outcome, at)
       SELECT 'jro' || substr(id, 4), run_id, tool_call_id, 'outcome', tool_name, summary, operation_digest, idempotent, trust_level, 'succeeded', at
         FROM operation_journal WHERE phase = 'intent' AND idempotent = 1`,
    );
    await expect(ctx.call('run.resume', { runId: run.id })).rejects.toMatchObject({ details: { reason: 'uncertain' } });
    const open = await ctx.call<{ entries: unknown[] }>('journal.list', { uncertainOnly: true, limit: 100 });
    expect(open.entries).toHaveLength(1);
  });
});

describe('R3.1 E3 closure: the repetition confirmation is for that operation only', () => {
  it('cannot be turned into a standing permission, and asks again next time', async () => {
    const remove = command('Remove-Item -Path gone.txt -ErrorAction SilentlyContinue; Write-Output ok');
    const { ctx, thread } = await workspace([remove, remove, remove, () => say('done')], 'write');
    const asked: ApprovalDTO[] = [];
    const refused: unknown[] = [];
    ctx.services.bus.on('approval.requested', (event) => {
      asked.push(event.payload);
      void (async () => {
        await wait(0);
        if (event.payload.view.warnings.includes('repeat_done')) {
          await ctx.call('approvals.decide', { approvalId: event.payload.id, decision: 'allow_always' }).catch((e: unknown) => refused.push(e));
        }
        await ctx.call('approvals.decide', { approvalId: event.payload.id, decision: 'allow_once' });
      })();
    });
    expect((await ctx.runUntilSettled(thread.id, 'go')).status).toBe('completed');
    expect(asked).toHaveLength(3);
    expect(refused).toHaveLength(2);
    expect(ctx.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM permission_rules')!.n).toBe(0);
  });

  it('leaves a policy refusal refused, without asking', async () => {
    const { ctx, thread } = await workspace([write('X'), () => say('done'), write('X', 'out.txt', 'X'), () => say('ok')], 'write');
    const approvals = ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'write');
    const { agent } = await ctx.call<{ agent: { id: string } }>('agents.create', { name: 'r', role: '', instructions: '' });
    await ctx.call('agents.update', { agentId: agent.id, name: 'r', role: '', instructions: '', toolPolicy: { files: false, terminal: true } });
    await ctx.call('threads.assign', { threadId: thread.id, agentId: agent.id });
    await ctx.runUntilSettled(thread.id, 'write');
    expect(approvals).toHaveLength(1);
    expect((await ctx.toolCalls(thread.id)).at(-1)).toMatchObject({ status: 'denied' });
  });
});
