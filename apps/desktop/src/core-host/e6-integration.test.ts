import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DomainError, type ContextPlanDTO, type ModelEvent } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** What the interface is told about a run, so that it shows only what the host can confirm. */

afterEach(runCleanups);

async function workspace(script: Step[], extra: Parameters<typeof setup>[0] = {}) {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'content');
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  const revoke = () => ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
  const send = (text = 'go') => ctx.runUntilSettled(made.thread.id, text);
  const plan = async (): Promise<ContextPlanDTO> =>
    (await ctx.call<{ plan: ContextPlanDTO }>('context.get', { threadId: made.thread.id, modelRef: ctx.modelRef })).plan;
  return { ctx, revoke, send, plan, ...made };
}

const answer = (text: string): Step => () => say(text);
const read: Step = () => useTool('r', 'fs__read_file', { path: 'a.txt' });
const cut = (text: string): Step => () => [{ type: 'text_delta', text }, { type: 'stop', reason: 'max_tokens' }];
const fail = (options: { retryAfterMs?: number } = {}): Step => () => [
  new DomainError('CONNECTIVITY', 'connection lost', { retryable: true, ...options }) as unknown as ModelEvent,
];

describe('R3.1 E6: activity of a run', () => {
  it('says when it generates and when it is continuing a cut off reply', async () => {
    const made = await workspace([read, cut('half '), answer('rest')]);
    const events: unknown[] = [];
    made.ctx.services.bus.on('run.progress', (event) => events.push(event.payload));
    const run = await made.send();
    expect(run.status).toBe('completed');
    expect(events).toMatchObject([
      { runId: run.id, threadId: made.thread.id, activity: { kind: 'generating' } },
      { activity: { kind: 'generating' } },
      { activity: { kind: 'continuing' } },
    ]);
  });

  it('tells a wait the provider asked for from the app own backoff', async () => {
    const made = await workspace([fail(), fail({ retryAfterMs: 5_000 }), answer('ok')]);
    const events: unknown[] = [];
    made.ctx.services.bus.on('run.retrying', (event) => events.push(event.payload));
    await made.send();
    expect(events).toMatchObject([{ providerAsked: false }, { providerAsked: true, delayMs: 5_000 }]);
  });

  it('keeps the wait in the snapshot, for a view opened while it lasts', async () => {
    let release = (): void => undefined;
    const made = await workspace([fail(), answer('ok')], {
      sleep: () => new Promise<void>((resolve) => { release = resolve; }),
    });
    const { runId } = await made.ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text: 'go', modelRef: made.ctx.modelRef });
    await expect.poll(() => made.ctx.waits.length).toBe(1);
    type Snapshot = { active: { activity?: { kind: string; retryAt?: string } } | null };
    const during = await made.ctx.call<Snapshot>('messages.list', { threadId: made.thread.id });
    expect(during.active?.activity).toMatchObject({ kind: 'retry_wait', attempt: 1, maxRetries: 3, code: 'CONNECTIVITY', providerAsked: false });
    expect(Date.parse(during.active?.activity?.retryAt ?? '')).not.toBeNaN();
    release();
    await expect.poll(async () => (await made.ctx.call<{ runs: { id: string; status: string }[] }>('runs.list', { threadId: made.thread.id })).runs.find((run) => run.id === runId)?.status).toBe('completed');
  });
});

describe('R3.1 E6: only what is happening', () => {
  it('stops saying it generates once the inference ends', async () => {
    const seen: unknown[] = [];
    const made = await workspace([read, answer('done')]);
    made.ctx.services.bus.on('tool.call', (event) => {
      if (event.payload.status !== 'succeeded') return;
      void made.ctx
        .call<{ active: { activity?: unknown } | null }>('messages.list', { threadId: made.thread.id })
        .then((snapshot) => seen.push(snapshot.active?.activity ?? null));
    });
    await made.send();
    expect(seen).toEqual([null]);
  });
});

describe('R3.1 E6: history left out of the request', () => {
  it('keeps reporting it after a summary has covered those turns', async () => {
    const made = await workspace([read, answer('old'), answer('two'), answer('three'), answer('four')], {
      contextWindow: 100_000,
      summary: JSON.stringify({ narrative: 'n' }),
    });
    await made.send();
    made.ctx.driver.run('UPDATE runs SET access_json = NULL');
    for (const text of ['b', 'c', 'd']) await made.send(text);
    const { compaction } = await made.ctx.call<{ compaction: unknown }>('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    expect(compaction).not.toBeNull();
    expect((await made.plan()).excluded.unknown).toBe(true);
  });

  it('reports nothing while everything may be sent', async () => {
    const made = await workspace([read, answer('seen')]);
    await made.send();
    expect((await made.plan()).excluded).toEqual({ access: false, unknown: false });
  });

  it('reports content that depended on access no longer granted, without the content', async () => {
    const made = await workspace([read, answer('ANSWER-SECRET')]);
    await made.send();
    await made.revoke();
    const plan = await made.plan();
    expect(plan.excluded).toEqual({ access: true, unknown: false });
    expect(JSON.stringify(plan)).not.toContain('ANSWER-SECRET');
  });

  it('reports answers whose provenance was never recorded', async () => {
    const made = await workspace([read, answer('old')]);
    await made.send();
    made.ctx.driver.run('UPDATE runs SET access_json = NULL');
    expect((await made.plan()).excluded.unknown).toBe(true);
  });
});
