import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SqlDriver } from './driver';
import { createSqlDriver } from './factory';
import { migrateWithBackup } from './migration-backup';
import { CORE_MIGRATIONS } from './migrations';
import { migrate } from './migrator';

/** An installation as R3 left it: schema up to 0012, one row in every table that matters. */
const R3_SCHEMA = CORE_MIGRATIONS.filter((migration) => migration.id < '0013');

const PRESERVED_TABLES = [
  'settings',
  'threads',
  'messages',
  'runs',
  'run_steps',
  'providers',
  'models',
  'credentials',
  'agents',
  'projects',
  'memories',
  'compactions',
  'tool_calls',
  'approvals',
  'operation_journal',
  'checkpoints',
] as const;

/** Inserts one row per table, filling every mandatory column from the live schema. */
function seed(driver: SqlDriver): void {
  driver.exec('PRAGMA foreign_keys = OFF');
  for (const table of PRESERVED_TABLES) {
    const columns = driver.all<{ name: string; type: string; notnull: number; pk: number; dflt_value: unknown }>(
      `PRAGMA table_info(${table})`,
    );
    expect(columns.length, `table ${table} exists in R3`).toBeGreaterThan(0);
    driver.exec('PRAGMA ignore_check_constraints = ON');
    driver.run(
      `INSERT INTO ${table} (${columns.map((column) => column.name).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map((column) => (column.type.toUpperCase().includes('INT') ? 1 : `${table}_${column.name}`)),
    );
  }
  driver.exec('PRAGMA ignore_check_constraints = OFF');
  driver.exec('PRAGMA foreign_keys = ON');
}

function snapshot(driver: SqlDriver, columnsOf: Map<string, string>): Record<string, unknown[]> {
  return Object.fromEntries(
    PRESERVED_TABLES.map((table) => [table, driver.all(`SELECT ${columnsOf.get(table) ?? '*'} FROM ${table}`)]),
  );
}

function columnsBefore(driver: SqlDriver): Map<string, string> {
  return new Map(
    PRESERVED_TABLES.map((table) => [
      table,
      driver.all<{ name: string }>(`PRAGMA table_info(${table})`).map((column) => column.name).join(', '),
    ]),
  );
}

function appliedIds(driver: SqlDriver): string[] {
  return driver.all<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id').map((row) => row.id);
}

describe.each(['better-sqlite3', 'node-sqlite'] as const)('migrateWithBackup (%s)', (backend) => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'cas-backup-'));
    path = join(directory, 'studio.db');
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  async function r3Profile(): Promise<SqlDriver> {
    const driver = await createSqlDriver({ path, backend });
    migrate(driver, R3_SCHEMA);
    seed(driver);
    return driver;
  }

  it('backs up an existing R3 profile, WAL data included, and keeps every row', async () => {
    const driver = await r3Profile();
    const columns = columnsBefore(driver);
    const before = snapshot(driver, columns);
    try {
      const result = await migrateWithBackup(driver, path, backend);
      expect(result.applied).toEqual(['0013_r3_1_run_continuity', '0014_r3_1_call_access', '0015_r3_1_provenance', '0016_summarizer_usage', '0017_permission_settings', '0018_r3_tool_call_position', '0019_thread_organization', '0020_thread_plans', '0021_artifacts', '0022_plan_origins', '0023_deleted_conversation_guard', '0024_artifact_project_and_rejection_source', '0025_pending_file_deletions', '0026_purged_conversations', '0027_work_plans', '0028_folder_trust', '0029_attachments', '0030_permission_modes', '0031_reasoning_choices', '0032_delegations', '0033_delegation_activity', '0034_delegation_privacy', '0035_project_resources']);
      expect(result.backupPath).toBe(`${path}.pre-0013`);
      expect(snapshot(driver, columns)).toEqual(before);
    } finally {
      driver.close();
    }
    const copy = await createSqlDriver({ path: `${path}.pre-0013`, backend });
    try {
      expect(appliedIds(copy).at(-1)).toBe('0012_r3_command_rule_identity');
      expect(snapshot(copy, columns)).toEqual(before);
    } finally {
      copy.close();
    }
  });

  it('copies a profile left in the middle of R3.1 before the rest of its migrations', async () => {
    const driver = await r3Profile();
    migrate(driver, CORE_MIGRATIONS.filter((migration) => migration.id < '0014'));
    const columns = columnsBefore(driver);
    const before = snapshot(driver, columns);
    try {
      const result = await migrateWithBackup(driver, path, backend);
      expect(result).toEqual({ applied: ['0014_r3_1_call_access', '0015_r3_1_provenance', '0016_summarizer_usage', '0017_permission_settings', '0018_r3_tool_call_position', '0019_thread_organization', '0020_thread_plans', '0021_artifacts', '0022_plan_origins', '0023_deleted_conversation_guard', '0024_artifact_project_and_rejection_source', '0025_pending_file_deletions', '0026_purged_conversations', '0027_work_plans', '0028_folder_trust', '0029_attachments', '0030_permission_modes', '0031_reasoning_choices', '0032_delegations', '0033_delegation_activity', '0034_delegation_privacy', '0035_project_resources'], backupPath: `${path}.pre-0014` });
      expect(snapshot(driver, columns)).toEqual(before);
    } finally {
      driver.close();
    }
    const copy = await createSqlDriver({ path: `${path}.pre-0014`, backend });
    try {
      expect(appliedIds(copy).at(-1)).toBe('0013_r3_1_run_continuity');
      expect(snapshot(copy, columns)).toEqual(before);
    } finally {
      copy.close();
    }
  });

  it('does nothing the second time and never backs up a new profile', async () => {
    const driver = await r3Profile();
    try {
      await migrateWithBackup(driver, path, backend);
      const second = await migrateWithBackup(driver, path, backend);
      expect(second).toEqual({ applied: [], backupPath: null });
    } finally {
      driver.close();
    }
    const freshPath = join(directory, 'fresh.db');
    const fresh = await createSqlDriver({ path: freshPath, backend });
    try {
      const result = await migrateWithBackup(fresh, freshPath, backend);
      expect(result.backupPath).toBeNull();
      expect(result.applied).toContain('0013_r3_1_run_continuity');
      expect(existsSync(`${freshPath}.pre-0013`)).toBe(false);
    } finally {
      fresh.close();
    }
  });

  it('never overwrites an existing copy', async () => {
    writeFileSync(`${path}.pre-0013`, 'an earlier copy');
    const driver = await r3Profile();
    try {
      const result = await migrateWithBackup(driver, path, backend);
      expect(result.backupPath).toBe(`${path}.pre-0013-2`);
      expect(readFileSync(`${path}.pre-0013`, 'utf8')).toBe('an earlier copy');
    } finally {
      driver.close();
    }
  });

  it('does not migrate when the copy cannot be made', async () => {
    const driver = await r3Profile();
    const failing: SqlDriver = {
      backend: driver.backend,
      exec: (sql) => driver.exec(sql),
      all: <T>(sql: string, params?: unknown[]) => driver.all<T>(sql, params),
      get: <T>(sql: string, params?: unknown[]) => driver.get<T>(sql, params),
      close: () => driver.close(),
      run: (sql, params) => {
        if (sql.startsWith('VACUUM')) throw new Error('disk full');
        driver.run(sql, params);
      },
    };
    try {
      await expect(migrateWithBackup(failing, path, backend)).rejects.toThrow(/backup/i);
      expect(appliedIds(driver).at(-1)).toBe('0012_r3_command_rule_identity');
      expect(existsSync(`${path}.pre-0013`)).toBe(false);
    } finally {
      driver.close();
    }
  });

  it('copies before any later migration, without it being listed anywhere', async () => {
    const driver = await createSqlDriver({ path, backend });
    const future = [...CORE_MIGRATIONS, { id: '0900_future', sql: 'CREATE TABLE future (id TEXT)' }];
    try {
      migrate(driver);
      const result = await migrateWithBackup(driver, path, backend, future);
      expect(result).toEqual({ applied: ['0900_future'], backupPath: `${path}.pre-0900` });
      expect(await migrateWithBackup(driver, path, backend, future)).toEqual({ applied: [], backupPath: null });
    } finally {
      driver.close();
    }
  });
});
