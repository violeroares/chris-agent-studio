import { describe, expect, it } from 'vitest';
import { createSqlDriver, migrate } from './index';
import type { SqlDriver } from './driver';
import { CORE_MIGRATIONS, type SqlMigration } from './migrations';

const CORE_MIGRATION_IDS = [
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
];

const betterSqlite3Available = await import('./better-sqlite3-driver')
  .then((mod) => {
    const driver = new mod.BetterSqlite3Driver(':memory:');
    driver.close();
    return true;
  })
  .catch(() => false);

const AVAILABLE_BACKENDS: Array<SqlDriver['backend']> = betterSqlite3Available
  ? ['better-sqlite3', 'node-sqlite']
  : ['node-sqlite'];

describe('migrate', () => {
  it('applies the core migrations once and records them', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      const first = migrate(driver);
      expect(first.applied).toEqual(CORE_MIGRATION_IDS);
      const tables = driver
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .map((row) => row.name);
      expect(tables).toContain('settings');
      expect(tables).toContain('schema_migrations');
      // R1 conversation + provider tables are part of the core set.
      expect(tables).toContain('threads');
      expect(tables).toContain('providers');
      const second = migrate(driver);
      expect(second.applied).toEqual([]);
      const rows = driver.all<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id');
      expect(rows.map((row) => row.id)).toEqual(CORE_MIGRATION_IDS);
    } finally {
      driver.close();
    }
  });

  it('leaves existing tables untouched when re-run', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      migrate(driver);
      driver.run("INSERT INTO settings (key, value, updated_at) VALUES ('theme', '\"dark\"', 'now')");
      migrate(driver);
      const row = driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'theme'");
      expect(row?.value).toBe('"dark"');
    } finally {
      driver.close();
    }
  });
});

describe('migrate transaction mechanics (H02, driver-agnostic)', () => {
  class RecordingDriver implements SqlDriver {
    readonly backend = 'node-sqlite' as const;
    readonly statements: string[] = [];
    failRun = false;

    exec(sql: string): void {
      this.statements.push(sql);
    }

    run(sql: string): void {
      this.statements.push(sql);
      if (this.failRun) {
        throw new Error('insert failed');
      }
    }

    all<T = Record<string, unknown>>(): T[] {
      return [];
    }

    get<T = Record<string, unknown>>(): T | undefined {
      return undefined;
    }

    close(): void {}
  }

  it('commits the migration SQL and its registration in one section, in order', () => {
    const driver = new RecordingDriver();
    const migration: SqlMigration = { id: 'm1', sql: 'CREATE TABLE t (x TEXT);' };
    const result = migrate(driver, [migration]);
    expect(result.applied).toEqual(['m1']);
    const begin = driver.statements.indexOf('BEGIN IMMEDIATE');
    const sql = driver.statements.indexOf(migration.sql);
    const insert = driver.statements.findIndex((entry) => entry.startsWith('INSERT INTO schema_migrations'));
    const commit = driver.statements.indexOf('COMMIT');
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(sql).toBeGreaterThan(begin);
    expect(insert).toBeGreaterThan(sql);
    expect(commit).toBeGreaterThan(insert);
    expect(driver.statements).not.toContain('ROLLBACK');
  });

  it('rolls back when the registration fails after the SQL succeeded', () => {
    const driver = new RecordingDriver();
    driver.failRun = true;
    const migration: SqlMigration = { id: 'm1', sql: 'CREATE TABLE t (x TEXT);' };
    expect(() => migrate(driver, [migration])).toThrow('insert failed');
    expect(driver.statements).toContain('BEGIN IMMEDIATE');
    expect(driver.statements).toContain('ROLLBACK');
    expect(driver.statements).not.toContain('COMMIT');
  });
});

describe.each(AVAILABLE_BACKENDS)('migrate atomicity on real databases (%s)', (backend) => {
  it('rolls back a migration that fails mid-SQL, keeping the registration out', async () => {
    const driver = await createSqlDriver({ path: ':memory:', backend });
    try {
      const failing: SqlMigration[] = [
        { id: 'test_a', sql: 'CREATE TABLE probe_a (x TEXT); CREATE TABLE probe_b (x TEXT);' },
        { id: 'test_b', sql: 'CREATE TABLE probe_c (x TEXT); SELECT * FROM missing_table;' },
      ];
      expect(() => migrate(driver, failing)).toThrow();
      const tables = driver
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name);
      // test_a committed on its own; test_b is fully rolled back.
      expect(tables).toContain('probe_a');
      expect(tables).toContain('probe_b');
      expect(tables).not.toContain('probe_c');
      const rows = driver.all<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id');
      expect(rows.map((row) => row.id)).toEqual(['test_a']);
      // A corrected retry applies the pending migration cleanly.
      const retry = migrate(driver, [
        failing[0] as SqlMigration,
        { id: 'test_b', sql: 'CREATE TABLE probe_c (x TEXT);' },
      ]);
      expect(retry.applied).toEqual(['test_b']);
      expect(
        driver
          .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
          .map((row) => row.name),
      ).toContain('probe_c');
    } finally {
      driver.close();
    }
  });

  it('rolls back the SQL when the registration INSERT fails (atomic section)', async () => {
    const driver = await createSqlDriver({ path: ':memory:', backend });
    try {
      // The migration SQL inserts its own registration row first, so the
      // migrator's INSERT collides on the primary key inside the section.
      const poison: SqlMigration = {
        id: 'test_poison',
        sql: `INSERT INTO schema_migrations (id, applied_at) VALUES ('test_poison', 'x');
CREATE TABLE probe_d (x TEXT);`,
      };
      expect(() => migrate(driver, [poison])).toThrow();
      const tables = driver
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name);
      expect(tables).not.toContain('probe_d');
      const rows = driver.all<{ id: string }>('SELECT id FROM schema_migrations');
      expect(rows.map((row) => row.id)).not.toContain('test_poison');
    } finally {
      driver.close();
    }
  });

  it('upgrades an R0 database keeping existing preferences', async () => {
    const driver = await createSqlDriver({ path: ':memory:', backend });
    try {
      // R0 baseline: only 0001_init existed before R1.
      const r0 = migrate(driver, [CORE_MIGRATIONS[0] as SqlMigration]);
      expect(r0.applied).toEqual(['0001_init']);
      driver.run(
        "INSERT INTO settings (key, value, updated_at) VALUES ('theme', '\"dark\"', '2026-12-09T00:00:00.000Z')",
      );
      driver.run(
        "INSERT INTO settings (key, value, updated_at) VALUES ('lang', '\"es\"', '2026-12-09T00:00:00.000Z')",
      );
      driver.run(
        "INSERT INTO settings (key, value, updated_at) VALUES ('mode', '\"work\"', '2026-12-09T00:00:00.000Z')",
      );
      const result = migrate(driver);
      expect(result.applied).toEqual([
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
      const theme = driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'theme'");
      expect(theme?.value).toBe('"dark"');
      const lang = driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'lang'");
      expect(lang?.value).toBe('"es"');
      const mode = driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'mode'");
      expect(mode?.value).toBe('"work"');
      const tables = driver
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name);
      expect(tables).toContain('settings');
      expect(tables).toContain('threads');
      expect(tables).toContain('providers');
    } finally {
      driver.close();
    }
  });
});