import { afterEach, describe, expect, it } from 'vitest';
import { DomainError, type ModelEvent, type RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** E2: what continuing a paused run does with the provider, and what a closed run leaves behind. */
afterEach(runCleanups);

// Pi's native auto-retry classifies a failure by its message (the old engine
// classified by code): a transient provider failure reads like this, and the
// harness's fast retry seam keeps the backoff out of the test's way.
const down = (): (ModelEvent | Error)[] => [new DomainError('CONNECTIVITY', 'connection refused', { retryable: true })];
const fastRetry = { baseDelayMs: 1 };

async function paused() {
  // The chosen model must exist as a discovered row: the run resolves it and
  // the engine registers it like any other model.
  const ctx = await setup({
    script: [down, down, down, down],
    retry: fastRetry,
    extraModels: [{ id: 'other-model', displayName: 'other', contextWindow: null, maxOutputTokens: null, capabilities: [], source: 'provider_api' }],
  });
  const { thread } = await ctx.project(tempDir(), 'write');
  const run = await ctx.runUntilSettled(thread.id, 'go');
  expect(run.status).toBe('interrupted');
  const runs = async () => (await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: thread.id })).runs;
  const settled = async () => {
    for (let i = 0; i < 600; i += 1) {
      const current = (await runs())[0]!;
      if (current.status !== 'streaming') return current;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('run did not settle');
  };
  return { ctx, thread, run, settled };
}

describe('resuming with another model', () => {
  it('uses the chosen model, and says so from then on', async () => {
    const { ctx, run, settled } = await paused();
    const chosen = { ...ctx.modelRef, modelId: 'other-model' };
    ctx.script.push(() => say('done'));
    await ctx.call('run.resume', { runId: run.id, modelRef: chosen });
    expect((await settled()).modelRef).toEqual(chosen);
    expect(ctx.requests.at(-1)!.model).toBe('other-model');
  });

  it('keeps the original one when none is chosen', async () => {
    const { ctx, run, settled } = await paused();
    ctx.script.push(() => say('done'));
    await ctx.call('run.resume', { runId: run.id });
    expect((await settled()).modelRef).toEqual(ctx.modelRef);
  });
});

describe('a closed run', () => {
  it('leaves no operation in progress and no approval waiting', async () => {
    const ctx = await setup({ script: [() => useTool('c1', 'powershell', { command: 'Set-Content x y' }), () => say('done')] });
    const { thread } = await ctx.project(tempDir(), 'write');
    const asked = new Promise<void>((resolve) => ctx.services.bus.on('approval.requested', () => resolve()));
    const { runId } = await ctx.call<{ runId: string }>('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
    await asked;
    await ctx.call('run.cancel', { runId });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const open = (await ctx.toolCalls(thread.id)).filter((call) => ['planned', 'running', 'pending_approval'].includes(call.status));
    expect(open).toEqual([]);
    expect((await ctx.call<{ approvals: unknown[] }>('approvals.list', { status: 'pending' })).approvals).toEqual([]);
  });
});
