import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newEntityId, type RunPlacement } from '@cas/protocol';
import {
  CORE_MIGRATIONS,
  createSqlDriver,
  migrate,
  RunRepository,
  SettingsRepository,
  ThreadRepository,
  type SqlDriver,
} from './index';

const MODEL_REF = { providerId: 'prv_local', modelId: 'qwen4' };
const PLACEMENT: RunPlacement = {
  runtime: { location: 'local' },
  inference: { kind: 'model', location: 'local-engine', providerId: 'prv_local', modelId: 'qwen4' },
};

const R1_TABLES = [
  'threads',
  'messages',
  'runs',
  'run_steps',
  'providers',
  'models',
  'credentials',
  'secrets',
];

async function openDb(path: string): Promise<SqlDriver> {
  return createSqlDriver({ path });
}

function tableNames(driver: SqlDriver): string[] {
  return driver
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map((row) => row.name);
}

describe('R1 migrations', () => {
  it('applies a fresh database with every migration in order', async () => {
    const driver = await openDb(':memory:');
    try {
      const result = migrate(driver);
      expect(result.applied).toEqual([
        '0001_init',
        '0002_r1_conversations',
        '0003_r1_providers',
        '0004_r1_run_exclusion',
        '0005_r1_message_status',
        '0006_r2_agents_projects',
        '0007_r2_memory_context',
        '0008_r2_project_docs',
        '0009_r2_memory_rejections',
        '0010_r2_folders_read_only',
        '0011_r3_tools_permissions',
        '0012_r3_command_rule_identity',
        '0013_r3_1_run_continuity',
        '0014_r3_1_call_access',
        '0015_r3_1_provenance',
        '0016_summarizer_usage', '0017_permission_settings', '0018_r3_tool_call_position', '0019_thread_organization', '0020_thread_plans', '0021_artifacts', '0022_plan_origins', '0023_deleted_conversation_guard', '0024_artifact_project_and_rejection_source', '0025_pending_file_deletions', '0026_purged_conversations', '0027_work_plans', '0028_folder_trust', '0029_attachments', '0030_permission_modes', '0031_reasoning_choices', '0032_delegations', '0033_delegation_activity', '0034_delegation_privacy', '0035_project_resources',
      ]);
      for (const table of R1_TABLES) {
        expect(tableNames(driver)).toContain(table);
      }
    } finally {
      driver.close();
    }
  });

  it('is idempotent: re-running migrate applies nothing', async () => {
    const driver = await openDb(':memory:');
    try {
      migrate(driver);
      expect(migrate(driver).applied).toEqual([]);
      expect(migrate(driver).applied).toEqual([]);
    } finally {
      driver.close();
    }
  });

  it('extends an R0 (0001-only) database to R1 and preserves settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-r1-mig-'));
    try {
      const file = join(dir, 'studio.db');
      // Simulate an installed R0 build: only 0001_init applied, settings written.
      const r0 = await openDb(file);
      migrate(r0, CORE_MIGRATIONS.filter((migration) => migration.id === '0001_init'));
      const r0Settings = new SettingsRepository(r0);
      r0Settings.set('theme', 'dark');
      r0Settings.set('lang', 'es');
      r0Settings.set('responseFont', 'serif');
      r0.close();

      // Reopen with the full set: 0002 + 0003 + 0004 + 0005 apply, R0 rows
      // survive.
      const r1 = await openDb(file);
      try {
        expect(migrate(r1).applied).toEqual([
          '0002_r1_conversations',
          '0003_r1_providers',
          '0004_r1_run_exclusion',
          '0005_r1_message_status',
          '0006_r2_agents_projects',
          '0007_r2_memory_context',
          '0008_r2_project_docs',
          '0009_r2_memory_rejections',
          '0010_r2_folders_read_only',
          '0011_r3_tools_permissions',
        '0012_r3_command_rule_identity',
        '0013_r3_1_run_continuity',
        '0014_r3_1_call_access',
        '0015_r3_1_provenance',
        '0016_summarizer_usage', '0017_permission_settings', '0018_r3_tool_call_position', '0019_thread_organization', '0020_thread_plans', '0021_artifacts', '0022_plan_origins', '0023_deleted_conversation_guard', '0024_artifact_project_and_rejection_source', '0025_pending_file_deletions', '0026_purged_conversations', '0027_work_plans', '0028_folder_trust', '0029_attachments', '0030_permission_modes', '0031_reasoning_choices', '0032_delegations', '0033_delegation_activity', '0034_delegation_privacy', '0035_project_resources',
        ]);
        const r1Settings = new SettingsRepository(r1);
        expect(r1Settings.get('theme')).toBe('dark');
        expect(r1Settings.get('lang')).toBe('es');
        expect(r1Settings.get('responseFont')).toBe('serif');
        for (const table of R1_TABLES) {
          expect(tableNames(r1)).toContain(table);
        }
        // The settings table is untouched by the new migrations.
        expect(migrate(r1).applied).toEqual([]);
      } finally {
        r1.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('0004 demotes duplicate active runs from a pre-fix database and enforces the index', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-r1-excl-'));
    try {
      const file = join(dir, 'studio.db');
      // Simulate an installed pre-0004 database: the sendChat/resume race could
      // leave several active runs on one thread (no uniqueness index yet).
      const legacy = await openDb(file);
      migrate(
        legacy,
        CORE_MIGRATIONS.filter((migration) => migration.id !== '0004_r1_run_exclusion'),
      );
      const legacyThreads = new ThreadRepository(legacy);
      const legacyRuns = new RunRepository(legacy);
      const raceThread = legacyThreads.create({ title: 'race' });
      const olderQueued = legacyRuns.create({
        threadId: raceThread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      const newerQueued = legacyRuns.create({
        threadId: raceThread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      const mixedThread = legacyThreads.create({ title: 'mixed' });
      const mixedQueued = legacyRuns.create({
        threadId: mixedThread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      const mixedStreaming = legacyRuns.create({
        threadId: mixedThread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      legacyRuns.markStreaming(mixedStreaming.id);
      legacy.close();

      const upgraded = await openDb(file);
      try {
        expect(migrate(upgraded).applied).toEqual(['0004_r1_run_exclusion']);
        const runs = new RunRepository(upgraded);
        // Two queued duplicates: the newest insertion is kept, the older one
        // is discarded (not interrupted: a spurious duplicate must not offer
        // resume, which would re-execute the same trigger message).
        expect(runs.get(newerQueued.id)?.status).toBe('queued');
        expect(runs.get(olderQueued.id)?.status).toBe('discarded');
        // Queued + streaming: the advanced (streaming) run is kept.
        expect(runs.get(mixedStreaming.id)?.status).toBe('streaming');
        expect(runs.get(mixedQueued.id)?.status).toBe('discarded');
        // The partial unique index is registered and enforced by the database.
        const index = upgraded.get<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_runs_one_active_per_thread'",
        );
        expect(index?.name).toBe('idx_runs_one_active_per_thread');
        expect(() =>
          runs.create({
            threadId: raceThread.id,
            triggerMessageId: newEntityId('msg'),
            modelRef: MODEL_REF,
            placement: PLACEMENT,
          }),
        ).toThrow();
        // A terminal run frees the thread for a new one.
        runs.markCompleted(newerQueued.id, Date.now(), null);
        const next = runs.create({
          threadId: raceThread.id,
          triggerMessageId: newEntityId('msg'),
          modelRef: MODEL_REF,
          placement: PLACEMENT,
        });
        expect(next.status).toBe('queued');
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('0005 adds the message completion state defaulting to complete', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-r1-msgstatus-'));
    try {
      const file = join(dir, 'studio.db');
      // Simulate an installed pre-0005 database.
      const legacy = await openDb(file);
      migrate(
        legacy,
        CORE_MIGRATIONS.filter((migration) => migration.id !== '0005_r1_message_status'),
      );
      legacy.close();

      const upgraded = await openDb(file);
      try {
        expect(migrate(upgraded).applied).toEqual(['0005_r1_message_status']);
        const columns = upgraded.all<{ name: string; notnull: number; dflt_value: string | null }>(
          'PRAGMA table_info(messages)',
        );
        const status = columns.find((column) => column.name === 'status');
        expect(status?.notnull).toBe(1);
        expect(status?.dflt_value).toBe("'complete'");
      } finally {
        upgraded.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});