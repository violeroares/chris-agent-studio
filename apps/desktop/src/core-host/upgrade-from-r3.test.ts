import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ApprovalRepository,
  CORE_MIGRATIONS,
  CheckpointRepository,
  JournalRepository,
  MessageRepository,
  createSqlDriver,
  migrate,
  migrateWithBackup,
  type SqlDriver,
} from '@cas/persistence';
import type { ModelEvent, ModelProvider, ModelRequest } from '@cas/protocol';
import { createCoreHostServices } from './composition';
import { buildScriptedRuntime, say } from './scripted-model';

/**
 * An installation as R3 left it (schema 0012), filled through the app's own handlers where the
 * tables did not change, then upgraded and read back. Isolated profile in a temporary folder.
 */

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});

function tempDir(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'cas-upgrade-')));
  directories.push(directory);
  return directory;
}

const requests: ModelRequest[] = [];
async function openServices(driver: SqlDriver, dataDir: string, folder: string) {
  // The registry-side provider: discovery and health only. Inference runs
  // through the scripted Pi runtime (the requests it drives are the CAS
  // ModelRequests the assertions below read).
  const provider = (): ModelProvider => ({
    id: 'scripted',
    kind: 'openai',
    location: 'cloud',
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    // Never called: inference runs through the scripted Pi runtime.
    stream(): AsyncIterable<ModelEvent> {
      throw new Error('inference is scripted through the Pi engine in tests');
    },
  });
  const runtime = await buildScriptedRuntime({ script: [() => say('ok')], requests });
  const services = createCoreHostServices({
    driver,
    secretChannel: { encrypt: async (value) => value, decrypt: async (value) => value, close: () => undefined },
    providerFactory: provider,
    modelRuntime: runtime,
    dataDir,
    pickFolder: async () => folder,
    tools: { checkpointsDir: join(dataDir, 'checkpoints'), protectedRoots: [dataDir], confirmWriteAccess: async () => true },
  });
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => (await services.handlers[method]!(params)) as T;
  return { services, call };
}

type Call = Awaited<ReturnType<typeof openServices>>['call'];
const READS: ReadonlyArray<readonly [string, unknown]> = [
  ['providers.list', {}],
  ['agents.list', {}],
  ['projects.list', {}],
  ['threads.list', {}],
  ['memory.list', {}],
  ['approvals.list', {}],
  ['checkpoints.list', {}],
];

async function readAll(call: Call, threadId: string, providerId: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [method, params] of READS) out[method] = await call(method, params);
  for (const method of ['messages.list', 'toolCalls.list', 'journal.list']) {
    out[method] = await call(method, { threadId });
  }
  out['models.list'] = await call('models.list', { providerId });
  out['runs.list'] = await call('runs.list', { threadId });
  return out;
}

describe('upgrade from R3', () => {
  it('keeps everything, copies the profile first and continues working', async () => {
    const dataDir = tempDir();
    const folder = join(tempDir(), 'project');
    mkdirSync(folder);
    const path = join(dataDir, 'studio.db');

    const old = await createSqlDriver({ path });
    migrate(old, CORE_MIGRATIONS.filter((migration) => migration.id < '0013'));
    const r3 = await openServices(old, dataDir, folder);
    const { provider } = await r3.call<{ provider: { id: string } }>('providers.upsert', {
      kind: 'openai',
      name: 'cloud',
      location: 'cloud',
      baseUrl: 'https://api.example.test/v1',
    });
    // A discovered model row: a run's modelRef resolves against SQLite and the
    // engine registers the model from it, exactly as discovery would have left
    // it. Written as R3 did — the models table did not change.
    old.run(
      `INSERT INTO models (provider_id, model_id, info_json, source, discovered_at) VALUES (?, 'scripted-model', ?, 'provider_api', 1)`,
      [provider.id, JSON.stringify({ id: 'scripted-model', displayName: 'scripted', contextWindow: null, maxOutputTokens: null, capabilities: [], source: 'provider_api' })],
    );
    await r3.call('agents.create', { name: 'Reviewer', role: 'review', instructions: 'Be careful.' });
    const { project } = await r3.call<{ project: { id: string } }>('projects.create', { name: 'p' });
    const { path: picked } = await r3.call<{ path: string }>('projects.pickFolder');
    await r3.call('projects.addFolder', { projectId: project.id, path: picked });
    await r3.call('memory.create', { scope: 'project', projectId: project.id, title: 'Fact', content: 'Uses pnpm.' });
    const { thread } = await r3.call<{ thread: { id: string } }>('threads.create', { projectId: project.id });

    // History of a run that wrote a file and was left interrupted.
    const modelRef = { providerId: provider.id, modelId: 'scripted-model' };
    const message = new MessageRepository(old).append({ threadId: thread.id, role: 'user', text: 'OLD-REQUEST' });
    // Written as R3 did: the current repository expects the current schema.
    const run = { id: 'run_01HF7YAT00FJTWARVS024XVPC2' };
    old.run(
      `INSERT INTO runs (id, thread_id, trigger_message_id, model_ref_json, placement_json, status, started_at, ended_at)
       VALUES (?, ?, ?, ?, ?, 'interrupted', 1, 2)`,
      [
        run.id,
        thread.id,
        message.id,
        JSON.stringify(modelRef),
        JSON.stringify({
          runtime: { location: 'local' },
          inference: { kind: 'model', location: 'cloud', providerId: provider.id, modelId: modelRef.modelId },
        }),
      ],
    );
    old.run(
      `INSERT INTO tool_calls (id, run_id, thread_id, seq, provider_call_id, tool_name, tool_version, trust_level, effects_json,
         status, input_summary, result_text, started_at, ended_at)
       VALUES ('tcl_01HF7YAT00FJTWARVS024XVPC2', ?, ?, 0, 'c1', 'fs.write_file', '1', 'N1', '[]', 'succeeded', 'new.txt', 'written', 1, 2)`,
      [run.id, thread.id],
    );
    const callId = 'tcl_01HF7YAT00FJTWARVS024XVPC2';
    const view = { title: 'Write file', target: 'new.txt', cwd: null, lines: [], preview: null, warnings: [] };
    new ApprovalRepository(old).create({
      runId: run.id,
      threadId: thread.id,
      projectId: project.id,
      toolCallId: callId,
      toolName: 'fs.write_file',
      toolVersion: '1',
      trustLevel: 'N1',
      effects: [],
      view,
      operationDigest: 'a'.repeat(64),
      dataLeavesDevice: true,
      rule: null,
      expiresAt: Date.now() + 1_000,
    });
    const journal = new JournalRepository(old);
    journal.appendIntent({
      runId: run.id,
      toolCallId: callId,
      toolName: 'fs.write_file',
      summary: 'Write new.txt',
      operationDigest: 'a'.repeat(64),
      idempotent: false,
      trustLevel: 'N1',
      checkpointId: null,
      canonicalJson: '{}',
    });
    journal.appendOutcome(callId, 'succeeded');
    old.run(`INSERT INTO permission_rules (id, project_id, kind, folder, created_at) VALUES ('rul_01HF7YAT00FJTWARVS024XVPC2', ?, 'fs_write', ?, 1)`, [project.id, folder]);
    new CheckpointRepository(old).create({
      id: 'chk_01HF7YAT00FJTWARVS024XVPC2',
      projectId: project.id,
      threadId: thread.id,
      runId: run.id,
      folderPath: folder,
      reason: 'fs.write_file',
      fileCount: 1,
      bytes: 3,
      complete: true,
    });
    old.run(
      `INSERT INTO compactions (id, thread_id, covers_from_message_id, covers_to_message_id, summary_json, model_ref_json,
         input_tokens, output_tokens, created_at, superseded_by)
       VALUES ('cmp_01HF7YAT00FJTWARVS024XVPC2', ?, 'msg_01HF7YAT00FJTWARVS024XVPC2', 'msg_01HF7YAT00FJTWARVS024XVPC2', ?, ?, 10, 5, 1,
               'cmp_01HF7YAT00FJTWARVS024XVPC3')`,
      [thread.id, JSON.stringify({ schemaVersion: 1, narrative: 'n' }), JSON.stringify(modelRef)],
    );
    const before = await readAll(r3.call, thread.id, provider.id);
    const compactionColumns = 'id, thread_id, summary_json, input_tokens, output_tokens, created_at, superseded_by';
    const compactionsBefore = old.all(`SELECT ${compactionColumns} FROM compactions`);
    r3.services.dispose();
    old.close();

    const driver = await createSqlDriver({ path });
    try {
      const migration = await migrateWithBackup(driver, path);
      expect(migration.backupPath).toBe(`${path}.pre-0013`);
      const next = await openServices(driver, dataDir, folder);
      await next.services.recoverTools();
      next.services.runtime.recoverInterruptedRuns();
      const after = await readAll(next.call, thread.id, provider.id);
      // Recovery cancels the approval nobody can answer any more; everything else reads the same.
      const { ['approvals.list']: approvalsBefore, ...restBefore } = before;
      const { ['approvals.list']: approvalsAfter, ...restAfter } = after;
      expect(restAfter).toEqual(restBefore);
      expect(JSON.stringify(approvalsAfter)).toContain('cancelled');
      expect(JSON.stringify(approvalsBefore)).toContain('pending');

      expect(driver.all(`SELECT ${compactionColumns} FROM compactions`)).toEqual(compactionsBefore);
      await expect(next.call('compactions.list', { threadId: thread.id })).resolves.toBeDefined();

      // A historical run has no transcript: it cannot be resumed after writing.
      await expect(next.call('run.resume', { runId: run.id })).rejects.toMatchObject({ details: { reason: 'side_effects' } });
      expect(requests).toHaveLength(0);
      next.services.dispose();
    } finally {
      driver.close();
    }
  }, 30_000);
});
