import type { StoredPlan, TranscriptScope } from '@cas/protocol';
import { describe, expect, it } from 'vitest';
import { replay } from './plan-model';
import { PlanService, type PlanStorePort } from './plan-service';

const HERE: TranscriptScope = { projectId: 'prj_a', agentId: null, folderIds: ['fld_1'], toolGroups: ['files'] };
const THERE: TranscriptScope = { ...HERE, projectId: 'prj_b', folderIds: ['fld_2'] };

function memoryStore() {
  const records = new Map<string, StoredPlan>();
  const store: PlanStorePort = {
    list: (threadId) => [...records.values()].filter((plan) => plan.threadId === threadId).sort((a, b) => a.number - b.number),
    save: (record, events) => {
      records.set(record.id, { ...record, events: [...(records.get(record.id)?.events ?? []), ...events] });
      return true;
    },
    transaction: (work) => work(),
  };
  return store;
}

let calls = 0;
const context = (scope = HERE, over: Record<string, unknown> = {}) => {
  calls += 1;
  return { threadId: 'thr_1', runId: 'run_1', toolCallId: `tcl_${String(calls)}`, textOffset: 7, scope, written: scope, ...over };
};

function make() {
  const store = memoryStore();
  let ids = 0;
  const service = new PlanService(store, { now: () => 1_000 }, () => `pln_${String((ids += 1))}`);
  const create = (tasks: unknown[] = [{ title: 'uno' }, { title: 'dos' }], replaces = 0, scope = HERE) =>
    service.create(context(scope), { replaces, title: 'Plan', tasks: tasks as never });
  const update = (input: Record<string, unknown>, scope = HERE) =>
    service.update(context(scope), { plan: 1, v: store.list('thr_1')[0]!.version, ...input } as never);
  const plan = (number = 1) => {
    const stored = store.list('thr_1')[number - 1]!;
    return { ...stored, data: { ...replay(stored.events), state: stored.state } };
  };
  const task = (key: string, number = 1) => plan(number).data.tasks.find((candidate) => candidate.key === key)!;
  return { store, service, create, update, plan, task };
}

describe('PlanService: creating', () => {
  it('identifies task origin from the creation operation even when two calls share a timestamp', () => {
    const { create, update, service } = make();
    create([{ title: 'Original' }]);
    expect(update({ add: [{ title: 'Complementaria' }] }).ok).toBe(true);
    expect(service.list('thr_1')[0]?.tasks.map(({ title, origin }) => [title, origin]))
      .toEqual([['Original', 'initial'], ['Complementaria', 'added']]);
  });
  it('gives stable keys, keeps subtasks under their parent and answers briefly', () => {
    const { create, plan } = make();
    const result = create([{ ref: 'a', title: 'uno' }, { title: 'dos', after: ['a'] }, { title: 'sub', parent: 'a' }]);
    expect(result).toMatchObject({ ok: true });
    expect(result.text).toBe(`plan 1 · v1 · 0/2 · added t1 (a), t2, t3\nPlan ID: ${plan().id}`);
    expect(plan().data.tasks.map((t) => [t.key, t.parent, t.after])).toEqual([['t1', null, []], ['t2', null, ['t1']], ['t3', 't1', []]]);
    expect(plan()).toMatchObject({ number: 1, anchorRunId: 'run_1', anchorOffset: 7 });
  });

  it('accepts refs named like the keys they will get, and refuses them when they would mislead', () => {
    const { create, plan } = make();
    expect(create([{ ref: 't1', title: 'uno' }, { ref: 't2', title: 'dos', after: ['t1'] }]).ok).toBe(true);
    expect(plan().data.tasks.map((t) => t.after)).toEqual([[], ['t1']]);
    const other = make();
    expect(other.create([{ ref: 't2', title: 'uno' }, { title: 'dos' }]).ok).toBe(false);
  });

  it('supersedes the active plan only when it is named, so a retry does nothing', () => {
    const { create, plan, store } = make();
    create();
    expect(create().ok).toBe(false);
    expect(create(undefined, 1).ok).toBe(true);
    expect(plan(1).data.state).toBe('superseded');
    expect(plan(2)).toMatchObject({ number: 2, data: { state: 'active' } });
    expect(create(undefined, 1).ok).toBe(false);
    expect(store.list('thr_1')).toHaveLength(2);
  });

  it('refuses three levels, unknown refs and dependencies that cannot be met', () => {
    const { create, store } = make();
    expect(create([{ ref: 'a', title: 'x' }, { ref: 'b', title: 'y', parent: 'a' }, { title: 'z', parent: 'b' }]).ok).toBe(false);
    expect(create([{ title: 'x', after: ['nope'] }]).ok).toBe(false);
    expect(create([{ ref: 'a', title: 'x', after: ['b'] }, { ref: 'b', title: 'y', after: ['a'] }]).ok).toBe(false);
    expect(create([{ ref: 'a', title: 'x' }, { title: 'y', parent: 'a', after: ['a'] }]).ok).toBe(false);
    expect(store.list('thr_1')).toEqual([]);
  });
});

describe('PlanService: updating', () => {
  it('changes nothing on a stale version and says the current one', () => {
    const { create, service, plan } = make();
    create();
    const result = service.update(context(), { plan: 1, v: 9, changes: [{ task: 't1', status: 'completed' }] });
    expect(result).toMatchObject({ ok: false });
    expect(result.text).toContain('v1');
    expect(plan().version).toBe(1);
  });

  it('applies a batch as a whole and checks it as it ends up', () => {
    const { create, update, task, plan } = make();
    create([{ title: 'uno' }, { title: 'dos', after: [] }]);
    update({ changes: [{ task: 't2', after: ['t1'] }] });
    expect(update({ changes: [{ task: 't2', status: 'in_progress' }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't2', status: 'in_progress' }, { task: 't1', status: 'completed' }] }).ok).toBe(true);
    expect([task('t1').status, task('t2').status]).toEqual(['completed', 'in_progress']);
    const before = plan().version;
    expect(update({ changes: [{ task: 't2', status: 'completed' }, { task: 't9', status: 'completed' }] }).ok).toBe(false);
    expect(plan().version).toBe(before);
  });

  it('wants a reason to block, fail, skip or reopen', () => {
    const { create, update, task } = make();
    create();
    for (const status of ['blocked', 'failed', 'skipped']) expect(update({ changes: [{ task: 't1', status }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't1', status: 'blocked', reason: 'falta la clave' }] }).ok).toBe(true);
    expect(task('t1').reason?.text).toBe('falta la clave');
    update({ changes: [{ task: 't1', status: 'completed' }] });
    expect(task('t1').reason).toBeNull();
    expect(update({ changes: [{ task: 't1', status: 'pending' }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't1', status: 'pending', reason: 'quedó mal' }] }).ok).toBe(true);
  });

  it('does not let a skipped task satisfy a dependency unless it is removed with a reason', () => {
    const { create, update } = make();
    create([{ ref: 'a', title: 'uno' }, { title: 'dos', after: ['a'] }]);
    update({ changes: [{ task: 't1', status: 'skipped', reason: 'no hace falta' }] });
    expect(update({ changes: [{ task: 't2', status: 'in_progress' }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't2', after: [] }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't2', after: [], reason: 'se puede sin ella', status: 'in_progress' }] }).ok).toBe(true);
  });

  it('keeps a parent open while a subtask is', () => {
    const { create, update } = make();
    create([{ ref: 'a', title: 'uno' }, { title: 'sub', parent: 'a' }]);
    expect(update({ changes: [{ task: 't1', status: 'completed' }] }).ok).toBe(false);
    expect(update({ changes: [{ task: 't2', status: 'completed' }, { task: 't1', status: 'completed' }] }).ok).toBe(true);
    expect(update({ add: [{ title: 'otra', parent: 't1' }] }).ok).toBe(false);
  });

  it('removes a task with its subtasks, keeps the history and never reuses a key', () => {
    const { create, update, plan, task } = make();
    create([{ ref: 'a', title: 'uno' }, { title: 'sub', parent: 'a' }, { title: 'dos', after: ['a'] }]);
    expect(update({ remove: ['t1'] }).ok).toBe(false);
    expect(update({ remove: ['t1'], changes: [{ task: 't3', after: [], reason: 'ya no depende' }] }).ok).toBe(true);
    expect([task('t1').removed, task('t2').removed]).toEqual([true, true]);
    expect(update({ add: [{ title: 'nueva', before: 't3' }] }).text).toContain('added t4');
    expect(plan().data.tasks.filter((t) => !t.removed).map((t) => t.key)).toEqual(['t4', 't3']);
    expect(plan().data.tasks.find((t) => t.key === 't1')?.title.text).toBe('uno');
  });

  it('makes no version or event of a change that changes nothing', () => {
    const { create, update, plan } = make();
    create();
    const events = plan().events.length;
    expect(update({ changes: [{ task: 't1', status: 'pending' }] }).ok).toBe(true);
    expect([plan().version, plan().events.length]).toEqual([1, events]);
  });

  it('closes as completed only with nothing left open, and then takes no more changes', () => {
    const { create, update, plan } = make();
    create();
    expect(update({ close: 'completed' }).ok).toBe(false);
    expect(update({ changes: [{ task: 't1', status: 'completed' }, { task: 't2', status: 'skipped', reason: 'sobra' }], close: 'completed' }).ok).toBe(true);
    expect(plan().data.state).toBe('closed');
    expect(update({ changes: [{ task: 't1', status: 'pending', reason: 'x' }] }).ok).toBe(false);
  });

  it('fails whole, naming the limit', () => {
    const { create, update, plan } = make();
    create(Array.from({ length: 60 }, (_, index) => ({ title: `t ${String(index)}` })));
    const result = update({ add: [{ title: 'uno más' }] });
    expect(result.ok).toBe(false);
    expect(result.text).toContain('60 tasks');
    expect(plan().version).toBe(1);
  });
});

describe('PlanService: what another scope may see (H-02)', () => {
  it('treats a plan from another scope as not there, and lets a new one take its place', () => {
    const { create, service, store } = make();
    create([{ title: 'MARK_SECRET' }]);
    for (const result of [
      service.get(context(THERE), {}),
      service.get(context(THERE), { plan: 1, history: true }),
      service.update(context(THERE), { plan: 1, v: 1, changes: [{ task: 't1', status: 'completed' }] }),
    ]) {
      expect(result.text).not.toContain('MARK_SECRET');
      expect(result.text).not.toContain('t1');
    }
    expect(service.summary('thr_1', THERE)).toBeNull();
    const created = service.create(context(THERE), { replaces: 0, title: 'Nuevo', tasks: [{ title: 'otra' }] });
    expect(created.ok).toBe(true);
    expect(store.list('thr_1')[0]!.state).toBe('superseded');
    expect(service.get(context(THERE), {}).text).not.toContain('MARK_SECRET');
  });

  it('keeps each text where it was written when only states change, and reports what a read depends on', () => {
    const { create, service, update, task } = make();
    create();
    const wider: TranscriptScope = { ...HERE, folderIds: ['fld_1', 'fld_9'] };
    update({ changes: [{ task: 't1', status: 'completed' }, { task: 't2', title: 'dos' }] }, wider);
    expect([task('t1').title.origin, task('t2').title.origin]).toEqual([HERE, HERE]);
    expect(service.get(context(wider), {}).access).toEqual({
      folderIds: ['fld_1'],
      toolGroups: ['files'],
      within: [{ projectId: HERE.projectId, agentId: HERE.agentId }],
    });
  });

  it('records what the request held on the texts it writes', () => {
    const { service, plan } = make();
    const held: TranscriptScope = { ...HERE, folderIds: ['fld_1', 'fld_2'] };
    service.create(context(HERE, { written: held }), { replaces: 0, title: 'P', tasks: [{ title: 'x' }] });
    expect(plan().data.tasks[0]!.title.origin).toEqual(held);
    expect(service.get(context(HERE), {}).text).not.toContain('x\n');
  });
});

describe('PlanService: reading', () => {
  it('gives the active plan as short lines, and keys without texts for the recovery note', () => {
    const { create, update, service, plan } = make();
    create([{ ref: 'a', title: 'uno' }, { title: 'sub', parent: 'a' }, { title: 'dos' }]);
    update({ changes: [{ task: 't3', status: 'blocked', reason: 'sin red' }] });
    expect(service.get(context(), {}).text).toBe(
      `plan 1 · v2 · active · 0/2 · "Plan"\nt1 pending uno\n  t2 pending sub\nt3 blocked dos — sin red\nPlan ID: ${plan().id}`,
    );
    expect(service.summary('thr_1', HERE)).toBe('plan 1 · v2 · 0/2 · t1 pending, t2 pending, t3 blocked');
  });

  it('includes what happened when asked for history', () => {
    const { create, update, service } = make();
    create();
    update({ remove: ['t2'] });
    const text = service.get(context(), { history: true }).text;
    expect(text).toContain('removed t2');
    expect(text).toContain('dos');
  });
});
