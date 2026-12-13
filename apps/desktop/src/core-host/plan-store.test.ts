import { PlanService, type PlanContext } from '@cas/core';
import type { TranscriptScope } from '@cas/protocol';
import { describe, expect, it } from 'vitest';
import {
  CORE_MIGRATIONS,
  createSqlDriver,
  migrate,
  PlanRepository,
  purgeConversation,
  type SqlDriver,
} from '@cas/persistence';

const SCOPE: TranscriptScope = { projectId: null, agentId: null, folderIds: [], toolGroups: ['files'] };
const UPGRADE = CORE_MIGRATIONS.findIndex((migration) => migration.id === '0027_work_plans');

function thread(driver: SqlDriver, id: string, deletedAt: number | null = null): void {
  driver.run(`INSERT INTO threads (id, title, mode, created_at, updated_at, deleted_at) VALUES (?, 't', 'chat', 1, 1, ?)`, [id, deletedAt]);
}

async function open(migrations = CORE_MIGRATIONS): Promise<SqlDriver> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver, migrations);
  return driver;
}

const context = (threadId: string, toolCallId: string, scope = SCOPE): PlanContext => ({
  threadId,
  runId: 'run_1',
  toolCallId,
  textOffset: 3,
  scope,
  written: scope,
});

describe('PlanRepository', () => {
  it('reads back exactly what the service saved', async () => {
    const driver = await open();
    thread(driver, 'thr_1');
    const repository = new PlanRepository(driver);
    let ids = 0;
    const service = new PlanService(repository, { now: () => 5 }, () => `pln_${String((ids += 1))}`);
    service.create(context('thr_1', 'a'), { replaces: 0, title: 'P', tasks: [{ title: 'uno' }] });
    service.update(context('thr_1', 'b'), { plan: 1, v: 1, changes: [{ task: 't1', status: 'completed', evidence: 'hecho' }] });
    service.create(context('thr_1', 'c'), { replaces: 1, title: 'Q', tasks: [{ title: 'dos' }] });
    expect(service.list('thr_1')).toMatchObject([
      { number: 1, state: 'superseded', version: 3, title: 'P', tasks: [{ key: 't1', status: 'completed', declared: ['hecho'] }] },
      { number: 2, state: 'active', version: 1, title: 'Q' },
    ]);
  });
});

describe('0027_work_plans', () => {
  async function upgraded() {
    const driver = await open(CORE_MIGRATIONS.slice(0, UPGRADE));
    const plan = (id: string, tasks: unknown, origins: unknown) =>
      driver.run(`INSERT INTO thread_plans (thread_id, tasks, origins_json, updated_at) VALUES (?, ?, ?, '2026-01-02T03:04:05.000Z')`, [
        id,
        typeof tasks === 'string' ? tasks : JSON.stringify(tasks),
        origins === null ? null : JSON.stringify(origins),
      ]);
    for (const id of ['thr_open', 'thr_done', 'thr_unknown', 'thr_bad']) thread(driver, id);
    thread(driver, 'thr_gone', 9);
    plan('thr_open', [{ title: 'uno "A"', status: 'completed' }, { title: 'dos', status: 'blocked' }, { title: 'tres', status: 'pending' }], [SCOPE, SCOPE, SCOPE]);
    plan('thr_done', [{ title: 'listo', status: 'completed' }], [SCOPE]);
    plan('thr_unknown', [{ title: 'viejo', status: 'pending' }], null);
    plan('thr_bad', 'not json', null);
    migrate(driver, CORE_MIGRATIONS);
    return { driver, service: new PlanService(new PlanRepository(driver), { now: () => 5 }, () => 'pln_new') };
  }

  it('copies every list with its states and recorded origins, and keeps the old table', async () => {
    const { driver, service } = await upgraded();
    expect(service.list('thr_open')).toMatchObject([
      {
        number: 1,
        state: 'active',
        version: 1,
        updatedAt: '2026-01-02T03:04:05.000Z',
        tasks: [
          { key: 't1', title: 'uno "A"', status: 'completed' },
          { key: 't2', title: 'dos', status: 'blocked' },
          { key: 't3', title: 'tres', status: 'pending' },
        ],
      },
    ]);
    expect(service.list('thr_done')).toMatchObject([{ state: 'closed', tasks: [{ status: 'completed' }] }]);
    expect(service.get({ threadId: 'thr_open', scope: SCOPE }, {}).text).toContain('t2 blocked dos');
    // Where a text was written is not invented.
    expect(service.get({ threadId: 'thr_unknown', scope: SCOPE }, {}).text).toBe('There is no plan here.');
    expect(service.list('thr_bad')).toEqual([]);
    expect(service.list('thr_gone')).toEqual([]);
    expect(driver.all('SELECT thread_id FROM thread_plans')).toHaveLength(4);
    // An imported plan goes on as any other.
    expect(service.update(context('thr_open', 'x'), { plan: 1, v: 1, changes: [{ task: 't3', status: 'completed' }] }).ok).toBe(true);
  });

  it('gives a deleted conversation no plan, and purging takes them', async () => {
    const { driver, service } = await upgraded();
    driver.run(`UPDATE threads SET deleted_at = 10 WHERE id = 'thr_open'`);
    purgeConversation(driver, 'thr_open');
    expect(service.list('thr_open')).toEqual([]);
    expect(driver.all(`SELECT 1 FROM plan_events WHERE thread_id = 'thr_open'`)).toEqual([]);
    service.create(context('thr_open', 'late'), { replaces: 0, title: 'tarde', tasks: [{ title: 'MARK_LATE' }] });
    expect(driver.all(`SELECT 1 FROM plan_events WHERE thread_id = 'thr_open'`)).toEqual([]);
    expect(driver.all(`SELECT 1 FROM plans WHERE thread_id = 'thr_open'`)).toEqual([]);
  });
});
