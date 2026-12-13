import { describe, expect, it } from 'vitest';
import { newEntityId, type OperationView } from '@cas/protocol';
import {
  AgentRepository,
  ApprovalRepository,
  CheckpointRepository,
  createSqlDriver,
  JournalRepository,
  migrate,
  PermissionSettingsRepository,
  ProjectRepository,
  ToolCallRepository,
  type SqlBackend,
  type SqlDriver,
} from './index';
import { CORE_MIGRATIONS } from './migrations';

const VIEW: OperationView = { title: 'Run command', target: 'npm test', cwd: 'C:\\p', lines: [], preview: null, warnings: ['n2_full_permissions'] };
const PRJ = newEntityId('prj');
const LEGACY = newEntityId('agt');
const DIGEST = 'a'.repeat(64);

async function setup(backend?: SqlBackend) {
  const driver = await createSqlDriver({ path: ':memory:', ...(backend ? { backend } : {}) });
  migrate(driver);
  return {
    driver,
    calls: new ToolCallRepository(driver),
    approvals: new ApprovalRepository(driver),
    journal: new JournalRepository(driver),
    settings: new PermissionSettingsRepository(driver),
    checkpoints: new CheckpointRepository(driver),
    projects: new ProjectRepository(driver),
    agents: new AgentRepository(driver),
  };
}

function seedRun(driver: Awaited<ReturnType<typeof setup>>['driver']) {
  const threadId = newEntityId('thr');
  const runId = newEntityId('run');
  const messageId = newEntityId('msg');
  driver.run(`INSERT INTO threads (id, title, mode, created_at, updated_at) VALUES (?, 't', 'chat', 1, 1)`, [threadId]);
  driver.run(
    `INSERT INTO runs (id, thread_id, trigger_message_id, model_ref_json, placement_json, status, started_at) VALUES (?, ?, ?, '{}', '{}', 'streaming', 1)`,
    [runId, threadId, messageId],
  );
  return { threadId, runId };
}

describe('R3 persistence', () => {
  it('stores tool calls and cascades them with the run', async () => {
    const { driver, calls } = await setup();
    const { threadId, runId } = seedRun(driver);
    const call = calls.create({
      runId, threadId, providerCallId: 'call_1', toolName: 'fs.read_file', toolVersion: '1.0.0', trustLevel: 'N1',
      effects: ['read_fs'], status: 'running', inputSummary: '{"path":"a"}',
    });
    expect(call.seq).toBe(0);
    const done = calls.update(call.id, { status: 'succeeded', resultText: 'ok', endedAt: Date.now(), view: VIEW });
    expect(done).toMatchObject({ status: 'succeeded', resultText: 'ok' });
    expect(done.durationMs).not.toBeNull();
    expect(calls.listByThread(threadId)).toHaveLength(1);
    expect(calls.create({ runId, threadId, providerCallId: 'c2', toolName: 'fs.list', toolVersion: '1', trustLevel: 'N1', effects: [], status: 'running', inputSummary: '{}' }).seq).toBe(1);
    driver.run('DELETE FROM runs WHERE id = ?', [runId]);
    expect(calls.listByThread(threadId)).toHaveLength(0);
    driver.close();
  });

  it('recovery cancels what was waiting and marks what was running as unknown', async () => {
    const { driver, calls } = await setup();
    const { threadId, runId } = seedRun(driver);
    const base = { runId, threadId, toolVersion: '1', trustLevel: 'N2' as const, effects: ['exec' as const], inputSummary: '{}' };
    const waiting = calls.create({ ...base, providerCallId: 'a', toolName: 'terminal.run', status: 'pending_approval' });
    const running = calls.create({ ...base, providerCallId: 'b', toolName: 'terminal.run', status: 'running' });
    const finished = calls.create({ ...base, providerCallId: 'c', toolName: 'terminal.run', status: 'succeeded' });
    expect(calls.recoverInterrupted()).toEqual({ cancelled: 1, unknown: 1 });
    expect(calls.get(waiting.id)).toMatchObject({ status: 'cancelled', errorCode: 'CANCELLED' });
    expect(calls.get(running.id)).toMatchObject({ status: 'unknown', errorCode: 'RESULT_UNCERTAIN' });
    expect(calls.get(finished.id)?.status).toBe('succeeded');
    driver.close();
  });

  it('an approval is decided once, consumed once, and cannot be decided after it expired', async () => {
    const { driver, approvals } = await setup();
    const { threadId, runId } = seedRun(driver);
    const input = {
      runId, threadId, projectId: null, toolCallId: newEntityId('tcl'), toolName: 'terminal.run', toolVersion: '1.0.0',
      trustLevel: 'N2' as const, effects: ['exec' as const], view: VIEW, operationDigest: DIGEST, dataLeavesDevice: false, rule: null,
      expiresAt: Date.now() + 60_000,
    };
    const a = approvals.create(input);
    expect(a.status).toBe('pending');
    expect(approvals.decide(a.id, 'allow_once')).toBe(true);
    expect(approvals.decide(a.id, 'deny')).toBe(false); // a second click cannot flip it
    expect(approvals.get(a.id)).toMatchObject({ status: 'allowed', decision: 'allow_once' });
    expect(approvals.consume(a.id)).toBe(true);
    expect(approvals.consume(a.id)).toBe(false); // spent
    const expired = approvals.create({ ...input, expiresAt: Date.now() - 1 });
    expect(approvals.decide(expired.id, 'allow_once')).toBe(false);
    expect(approvals.expire(expired.id)).toBe(true);
    expect(approvals.get(expired.id)?.status).toBe('expired');
    const denied = approvals.create(input);
    approvals.decide(denied.id, 'deny');
    expect(approvals.consume(denied.id)).toBe(false); // a denial authorizes nothing
    driver.close();
  });

  it('cancels every pending approval at startup and lists by status', async () => {
    const { driver, approvals } = await setup();
    const { threadId, runId } = seedRun(driver);
    const make = () => approvals.create({
      runId, threadId, projectId: null, toolCallId: newEntityId('tcl'), toolName: 'fs.write_file', toolVersion: '1', trustLevel: 'N1',
      effects: ['write_fs'], view: VIEW, operationDigest: DIGEST, dataLeavesDevice: false, rule: null, expiresAt: Date.now() + 60_000,
    });
    const first = make();
    make();
    approvals.decide(first.id, 'allow_once');
    expect(approvals.cancelAllPending()).toHaveLength(1);
    expect(approvals.list({ status: 'pending' })).toHaveLength(0);
    expect(approvals.list({ status: 'cancelled' })).toHaveLength(1);
    expect(approvals.list({ threadId })).toHaveLength(2);
    driver.close();
  });

  it('the journal pairs intent and outcome and reports uncertain operations', async () => {
    const { driver, journal } = await setup();
    const { runId } = seedRun(driver);
    const base = { runId, toolName: 'fs.write_file', summary: 'write a.txt', operationDigest: DIGEST, idempotent: false, trustLevel: 'N1' as const, checkpointId: null, canonicalJson: '{"path":"a"}' };
    const done = newEntityId('tcl');
    const crashed = newEntityId('tcl');
    const unknown = newEntityId('tcl');
    journal.appendIntent({ ...base, toolCallId: done });
    journal.appendOutcome(done, 'succeeded');
    journal.appendIntent({ ...base, toolCallId: crashed });
    journal.appendIntent({ ...base, toolCallId: unknown });
    journal.appendOutcome(unknown, 'unknown');
    expect(journal.getByToolCall(done)).toMatchObject({ outcome: 'succeeded' });
    expect(journal.uncertain().map((u) => u.entry.toolCallId).sort()).toEqual([crashed, unknown].sort());
    expect(journal.uncertain().find((u) => u.entry.toolCallId === crashed)?.canonicalJson).toBe('{"path":"a"}');
    journal.resolve(crashed, 'marked_done');
    expect(journal.uncertain().map((u) => u.entry.toolCallId)).toEqual([unknown]);
    expect(() => journal.appendOutcome(newEntityId('tcl'), 'failed')).toThrow(/intent/);
    driver.close();
  });

  it('always-allow rules are kept in the project layer, without duplicates, and can be removed', async () => {
    const { driver, settings } = await setup();
    settings.set('project', 'prj_a', { mode: 'manual' });
    settings.addAllow('prj_a', 'Terminal(npm test)');
    settings.addAllow('prj_a', 'Terminal(npm test)');
    expect(settings.get('project', 'prj_a')).toEqual({ mode: 'manual', rules: { allow: ['Terminal(npm test)'] } });
    expect(settings.allowRules()).toEqual([{ projectId: 'prj_a', rule: 'Terminal(npm test)' }]);
    expect(settings.removeAllow('prj_b', 'Terminal(npm test)')).toBe(false);
    expect(settings.removeAllow('prj_a', 'Terminal(npm test)')).toBe(true);
    expect(settings.allowRules()).toEqual([]);
    driver.close();
  });

  it('migration 0030 translates the old modes and matrix without widening anything', async () => {
    const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
    migrate(driver, CORE_MIGRATIONS.filter((migration) => migration.id < '0030_permission_modes'));
    const insert = (scope: string, target: string, layer: object) =>
      driver.run('INSERT INTO permission_settings (scope, target_id, layer_json, updated_at) VALUES (?, ?, ?, 1)', [scope, target, JSON.stringify(layer)]);
    insert('global', '', { mode: 'ask' });
    insert('project', 'full', { mode: 'full' });
    insert('project', 'develop', { mode: 'develop', overrides: { write: 'ask', command: 'deny' } });
    insert('agent', 'full', { mode: 'full', overrides: { command_read: 'allow' } });
    migrate(driver);
    const settings = new PermissionSettingsRepository(driver);
    expect(settings.get('global')).toEqual({ mode: 'manual', rules: { deny: [], ask: ['Read'], allow: [] } });
    expect(settings.get('project', 'full')).toEqual({ mode: 'acceptEdits', legacyFullAccess: true, rules: { deny: [], ask: [], allow: [] } });
    expect(settings.get('project', 'develop')).toEqual({ mode: 'acceptEdits', rules: { deny: ['Terminal'], ask: ['Edit'], allow: [] } });
    expect(settings.get('agent', 'full')).toEqual({ rules: { deny: [], ask: [], allow: [] } });
    driver.close();
  });

  it('checkpoints keep metadata and retention picks the oldest', async () => {
    const { driver, checkpoints } = await setup();
    for (let i = 0; i < 4; i += 1) {
      checkpoints.create({ id: newEntityId('chk', 1000 + i), projectId: PRJ, threadId: null, runId: null, folderPath: 'C:\\p', reason: 'fs.edit', fileCount: i, bytes: 10, complete: true }, 1000 + i);
    }
    expect(checkpoints.list({ projectId: PRJ })).toHaveLength(4);
    expect(checkpoints.olderThanNewest(PRJ, 2)).toHaveLength(2);
    const newest = checkpoints.list({ projectId: PRJ })[0];
    checkpoints.markRestored(newest?.id as string);
    expect(checkpoints.get(newest?.id as string)?.restoredAt).not.toBeNull();
    driver.close();
  });

  it('agents store their tool policy and default to files + terminal', async () => {
    const { driver, agents } = await setup();
    const created = agents.create({ name: 'A', role: '', instructions: '', modelRef: null, toolPolicy: { files: true, terminal: false, planning: true } });
    expect(created.toolPolicy).toEqual({ files: true, terminal: false, planning: true });
    driver.run(`INSERT INTO agents (id, kind, name, created_at, updated_at) VALUES (?, 'own', 'Old', 1, 1)`, [LEGACY]);
    expect(agents.get(LEGACY)?.toolPolicy).toEqual({ files: true, terminal: true, planning: true });
    driver.close();
  });

  it('folder access can be changed only for an existing folder of that project', async () => {
    const { driver, projects } = await setup();
    const p = projects.create({ name: 'A', description: '', instructions: '', defaultAgentId: null, defaultModelRef: null });
    const other = projects.create({ name: 'B', description: '', instructions: '', defaultAgentId: null, defaultModelRef: null });
    const withFolder = projects.addFolder(p.id, { path: 'C:\\x', kind: 'folder', access: 'read' });
    const folderId = withFolder.folders[0]?.id as string;
    expect(projects.setFolderAccess(other.id, folderId, 'write').folders).toHaveLength(0);
    expect(projects.get(p.id)?.folders[0]?.access).toBe('read');
    expect(projects.setFolderAccess(p.id, folderId, 'write').folders[0]?.access).toBe('write');
    driver.close();
  });
});

describe('E0 approval integrity (CAS 0.0.4 dogfooding)', () => {
  /** A command of the size seen in real use; `terminal.run` accepts up to 8 000 characters. */
  const LONG = `gh pr create --body "${'x'.repeat(4_700)}"`;

  const request = (runId: string, threadId: string, toolCallId: string, view: OperationView) => ({
    runId, threadId, projectId: null, toolCallId, toolName: 'terminal.run', toolVersion: '1', trustLevel: 'N2' as const,
    effects: ['exec' as const], view, operationDigest: DIGEST, dataLeavesDevice: false, rule: null, expiresAt: Date.now() + 60_000,
  });

  async function seeded() {
    const context = await setup();
    const { threadId, runId } = seedRun(context.driver);
    const call = context.calls.create({
      runId, threadId, providerCallId: 'c', toolName: 'terminal.run', toolVersion: '1', trustLevel: 'N2',
      effects: ['exec'], status: 'running', inputSummary: '{}',
    });
    return { ...context, threadId, runId, call };
  }

  it('stores and reads back the whole text of a long command', async () => {
    const { driver, calls, approvals, threadId, runId, call } = await seeded();
    const view = { ...VIEW, target: LONG };
    calls.update(call.id, { view });
    const approval = approvals.create(request(runId, threadId, call.id, view));
    expect(approval.view.target).toBe(LONG);
    expect(approvals.list({ status: 'pending' })).toHaveLength(1);
    expect(calls.listByThread(threadId)[0]?.view?.target).toBe(LONG);
    driver.close();
  });

  it('never writes a view it could not read back', async () => {
    const { driver, calls, approvals, threadId, runId, call } = await seeded();
    const view = { ...VIEW, target: 'x'.repeat(8_001) };
    expect(() => approvals.create(request(runId, threadId, call.id, view))).toThrow(/approval view/);
    expect(() => calls.update(call.id, { view })).toThrow(/tool call view/);
    expect(driver.all('SELECT id FROM approvals')).toEqual([]);
    expect(calls.get(call.id)?.view).toBeNull();
    driver.close();
  });

  it('keeps listing the valid rows and closes an unreadable pending one without allowing it', async () => {
    const { driver, calls, approvals, threadId, runId, call } = await seeded();
    const good = approvals.create(request(runId, threadId, call.id, VIEW));
    const bad = approvals.create(request(runId, threadId, call.id, VIEW));
    driver.run(`UPDATE approvals SET view_json = '{"title":1}' WHERE id = ?`, [bad.id]);
    driver.run(`UPDATE tool_calls SET view_json = 'not json' WHERE id = ?`, [call.id]);

    expect(approvals.list().map((row) => row.id)).toEqual([good.id]);
    expect(driver.get<{ status: string }>('SELECT status FROM approvals WHERE id = ?', [bad.id])?.status).toBe('cancelled');
    expect(approvals.get(bad.id)).toBeNull();
    expect(approvals.decide(bad.id, 'allow_once')).toBe(false);
    expect(calls.listByThread(threadId)[0]?.view).toBeNull();
    driver.close();
  });
});
