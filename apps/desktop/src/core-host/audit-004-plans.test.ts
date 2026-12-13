import { afterEach, describe, expect, it } from 'vitest';
import { PlanService } from '@cas/core';
import { ArtifactRepository, PlanRepository } from '@cas/persistence';
import { PLAN_LIMITS, planProgress, type ThreadSummary, type TranscriptScope } from '@cas/protocol';
import { runCleanups, say, setup, useTool } from './tools-test-harness';

/** Regressions of the independent audit of CAS 0.0.4 (CAS-004-06 to 09): limits and late writes. */
afterEach(runCleanups);

const HERE: TranscriptScope = { projectId: null, agentId: null, folderIds: [], toolGroups: [] };

async function service() {
  const ctx = await setup();
  const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
  let ids = 0;
  const plans = new PlanService(new PlanRepository(ctx.driver), { now: () => 1_000 }, () => `pln_${String((ids += 1))}`);
  const context = () => ({ threadId: thread.id, runId: 'run_1', toolCallId: `tcl_${String((ids += 1))}`, textOffset: 0, scope: HERE, written: HERE });
  const create = (replaces = 0, tasks: { title: string; ref?: string; parent?: string }[] = [{ title: 'uno' }]) =>
    plans.create(context(), { replaces, title: 'P', tasks });
  const update = (input: Record<string, unknown>) => plans.update(context(), { plan: 1, v: plans.list(thread.id)[0]!.version, ...input } as never);
  return { ctx, plans, threadId: thread.id, create, update, context };
}

/** Renames the only task until the history holds exactly the limit. */
async function full() {
  const made = await service();
  made.create();
  // Created and task added: two events so far.
  for (let seq = 3; seq <= PLAN_LIMITS.events; seq += 1) {
    expect(made.update({ changes: [{ task: 't1', title: `n${String(seq)}` }] }).ok).toBe(true);
  }
  expect(made.ctx.driver.all('SELECT 1 FROM plan_events')).toHaveLength(PLAN_LIMITS.events);
  return made;
}

describe('CAS-004-06: a full plan can still be left', () => {
  it('refuses ordinary changes and accepts closing it, keeping the history', async () => {
    const { ctx, plans, threadId, update } = await full();
    expect(update({ changes: [{ task: 't1', title: 'otra' }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't1', title: 'otra' }], close: 'abandoned' }).ok).toBe(false);
    expect(update({ close: 'abandoned' }).ok).toBe(true);
    expect(plans.list(threadId)[0]).toMatchObject({ state: 'abandoned' });
    expect(ctx.driver.all('SELECT 1 FROM plan_events')).toHaveLength(PLAN_LIMITS.events + 1);
    expect(update({ close: 'abandoned' }).ok).toBe(false);
  }, 60_000);

  it('accepts replacing it, once', async () => {
    const { plans, threadId, create } = await full();
    expect(create(1).ok).toBe(true);
    expect(create(1).ok).toBe(false);
    expect(plans.list(threadId).map((plan) => plan.state)).toEqual(['superseded', 'active']);
  }, 60_000);
});

describe('CAS-004-07: a write the database discards is not a success', () => {
  it('reports the plan as not saved and returns nothing changed', async () => {
    const { ctx, threadId, create } = await service();
    await ctx.call('threads.delete', { threadId });
    const result = create();
    expect(result.ok).toBe(false);
    expect(result.changed ?? []).toEqual([]);
    expect(ctx.driver.all('SELECT 1 FROM plans')).toEqual([]);
  });

  it('does not hand out an identifier for an artifact that was not kept', async () => {
    const { ctx, threadId } = await service();
    await ctx.call('threads.delete', { threadId });
    expect(new ArtifactRepository(ctx.driver).save(threadId, { title: 't', kind: 'document', content: 'c' })).toBeNull();
  });

  it('tells the model so when the conversation goes away while it answers', async () => {
    const ctx = await setup({ script: [] });
    const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', {});
    ctx.script.push(
      () => {
        ctx.driver.run('UPDATE threads SET deleted_at = ? WHERE id = ?', [Date.now(), thread.id]);
        return useTool('a1', 'artifact__save', { title: 't', kind: 'document', content: 'c' });
      },
      () => say('ok'),
    );
    await ctx.runUntilSettled(thread.id, 'guarda').catch(() => undefined);
    expect(ctx.driver.all('SELECT 1 FROM artifacts')).toEqual([]);
    expect(ctx.driver.all("SELECT 1 FROM tool_calls WHERE status = 'succeeded'")).toEqual([]);
  });
});

describe('CAS-004-08: unfinished subtasks never read as 100 %', () => {
  for (const status of ['failed', 'skipped'] as const) {
    it(`with a ${status} subtask`, async () => {
      const { plans, threadId, create, update } = await service();
      create(0, [{ ref: 'a', title: 'uno' }, { title: 'sub', parent: 'a' }]);
      update({ changes: [{ task: 't2', status, reason: 'x' }, { task: 't1', status: 'completed' }] });
      expect(update({ close: 'completed' }).ok).toBe(true);
      const progress = planProgress(plans.list(threadId)[0]!.tasks);
      expect(progress).toMatchObject({ done: 1, total: 1 });
      expect(progress.percent).toBeLessThan(100);
    });
  }

  it('still reads 100 % when everything is done', () => {
    expect(planProgress([{ parent: null, status: 'completed' }, { parent: 't1', status: 'completed' }]).percent).toBe(100);
  });
});

describe('CAS-004-09: 25 changes is the limit of the whole call', () => {
  const titles = (count: number) => Array.from({ length: count }, (_, index) => ({ title: `x${String(index)}` }));

  it('refuses 25 additions plus one change, applying none', async () => {
    const { plans, threadId, create, update } = await service();
    create();
    const result = update({ add: titles(25), changes: [{ task: 't1', title: 'otra' }] });
    expect(result.ok).toBe(false);
    expect(plans.list(threadId)[0]!.tasks).toHaveLength(1);
  });

  it('accepts exactly 25 across the three lists', async () => {
    const { create, update } = await service();
    create(0, [{ title: 'uno' }, { title: 'dos' }]);
    expect(update({ add: titles(23), changes: [{ task: 't1', title: 'otra' }], remove: ['t2'] }).ok).toBe(true);
  });
});

describe('CAS-004-08: the alternative count uses every task on both sides', () => {
  const sub = (status: 'completed' | 'failed') => ({ parent: 't1', status });

  it('reads 75 % with a done task, two done subtasks and a failed one', () => {
    const tasks = [{ parent: null, status: 'completed' as const }, sub('completed'), sub('completed'), sub('failed')];
    expect(planProgress(tasks)).toEqual({ done: 1, total: 1, skipped: 0, failed: 0, percent: 75 });
  });
});
