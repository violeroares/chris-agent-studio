import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalDTO, RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/**
 * Hardening: closing the app or reopening it over work in progress must never
 * claim more than was stored, and must leave nothing hanging.
 *
 * The old engine's R3.1 suites lived here too — a cancellation saved by a
 * retry loop, a write that ignored its abort signal, a retry wait ended on
 * closing, an interrupted turn left "to be continued", and a compaction
 * summary cut at its output limit. Those were mechanics of that engine; with
 * the Pi runtime they are gone (cancellation aborts the run at once, and
 * recovery on reopen settles every pending decision). What remains is the
 * property the Pi stack still owes, exercised over the real session and
 * approval machinery.
 */

afterEach(runCleanups);

const write: Step = () => useTool('w', 'write', { path: 'out.txt', content: 'LATE' });
const never: Step = () => say('never');

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The app closing: storage stops taking writes, then whatever is still running is stopped. */
async function close(ctx: Awaited<ReturnType<typeof setup>>): Promise<() => void> {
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

/** Starts a run that reaches the write approval and stays there waiting for a decision. */
async function pendingWrite(script: Step[] = [write, never]) {
  const folder = tempDir();
  const ctx = await setup({ script });
  const { thread } = await ctx.project(folder, 'write');
  const requested = new Promise<ApprovalDTO>((resolve) => {
    const off = ctx.services.bus.on('approval.requested', (event) => {
      off();
      resolve(event.payload);
    });
  });
  const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
  const approval = await requested;
  const run = async (): Promise<RunDTO> =>
    (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: thread.id })).runs.find((entry) => entry.id === runId)!;
  return { folder, ctx, thread, runId, approval, run };
}

describe('hardening: closing and reopening over pending work', () => {
  it('closes with an approval still waiting, without an uncaught failure and without running it', async () => {
    const made = await pendingWrite();
    const restore = await close(made.ctx);
    await pause(30);
    restore();
    await made.ctx.restart();
    // The decision never came and the write never ran: the folder is untouched.
    expect(existsSync(join(made.folder, 'out.txt'))).toBe(false);
  }, 30_000);

  it('recovers a run that was still waiting for a decision: the approval is cancelled, the run interrupted', async () => {
    const made = await pendingWrite();
    await made.ctx.restart();
    expect(existsSync(join(made.folder, 'out.txt'))).toBe(false);
    const { approvals } = await made.ctx.call<{ approvals: ApprovalDTO[] }>('approvals.list', { status: 'cancelled' });
    expect(approvals.map((entry) => entry.id)).toContain(made.approval.id);
    expect(await made.run()).toMatchObject({ status: 'interrupted', stopReason: 'app_restart' });
  }, 30_000);
});