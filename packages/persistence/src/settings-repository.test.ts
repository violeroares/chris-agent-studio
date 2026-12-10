import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CasError, type SettingsValue } from '@cas/protocol';
import { createSqlDriver, migrate, SettingsRepository, type SqlDriver } from './index';

async function openRepo(path: string): Promise<{ driver: SqlDriver; repo: SettingsRepository }> {
  const driver = await createSqlDriver({ path });
  migrate(driver);
  return { driver, repo: new SettingsRepository(driver) };
}

describe('SettingsRepository', () => {
  it('returns null for a key that was never set', async () => {
    const { driver, repo } = await openRepo(':memory:');
    try {
      expect(repo.get('lang')).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('round-trips and overwrites values', async () => {
    const { driver, repo } = await openRepo(':memory:');
    try {
      repo.set('theme', 'dark');
      repo.set('lang', 'en');
      repo.set('mode', 'work');
      expect(repo.get('theme')).toBe('dark');
      expect(repo.get('lang')).toBe('en');
      expect(repo.get('mode')).toBe('work');
      repo.set('theme', 'auto');
      expect(repo.get('theme')).toBe('auto');
    } finally {
      driver.close();
    }
  });

  it('rejects values that do not match the key schema', async () => {
    const { driver, repo } = await openRepo(':memory:');
    try {
      let caught: unknown;
      try {
        repo.set('theme', 'es' as unknown as SettingsValue);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CasError);
      expect((caught as CasError).code).toBe('E_VALIDATION');
    } finally {
      driver.close();
    }
  });

  it('rejects malformed values stored in the database', async () => {
    const { driver, repo } = await openRepo(':memory:');
    try {
      driver.run("INSERT INTO settings (key, value, updated_at) VALUES ('theme', 'not-json', 'x')");
      let caught: unknown;
      try {
        repo.get('theme');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CasError);
      expect((caught as CasError).code).toBe('E_INTERNAL');
    } finally {
      driver.close();
    }
  });

  it('rejects stored values that do not match the key schema', async () => {
    const { driver, repo } = await openRepo(':memory:');
    try {
      driver.run("INSERT INTO settings (key, value, updated_at) VALUES ('theme', '\"es\"', 'x')");
      let caught: unknown;
      try {
        repo.get('theme');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CasError);
      expect((caught as CasError).code).toBe('E_VALIDATION');
    } finally {
      driver.close();
    }
  });

  it('keeps data across a restart (file-backed database)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-persistence-'));
    try {
      const file = join(dir, 'studio.db');
      const first = await openRepo(file);
      first.repo.set('mode', 'chat');
      first.repo.set('theme', 'light');
      first.repo.set('selectedModel', { providerId: 'prv_local', modelId: 'qwen4' });
      first.driver.close();

      const second = await openRepo(file);
      try {
        expect(second.repo.get('mode')).toBe('chat');
        expect(second.repo.get('theme')).toBe('light');
        // R1-UX1-D8: the selected model survives the restart untouched.
        expect(second.repo.get('selectedModel')).toEqual({
          providerId: 'prv_local',
          modelId: 'qwen4',
        });
      } finally {
        second.driver.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('opens a pre-R0-UX.2 database without migration and extends it with the new keys', async () => {
    // Legacy simulation: a database written by the R0-UX build (only the
    // 0001_init migration applied, only theme/lang/mode rows). The settings
    // table is key-generic, so R0-UX.2 adds no SQL migration: migrate() is a
    // no-op over the legacy schema_migrations state and the new keys simply
    // read as null until the renderer persists them.
    const dir = mkdtempSync(join(tmpdir(), 'cas-persistence-legacy-'));
    try {
      const file = join(dir, 'studio.db');
      const legacy = await openRepo(file);
      legacy.repo.set('theme', 'dark');
      legacy.repo.set('lang', 'es');
      legacy.repo.set('mode', 'work');
      legacy.driver.close();

      const updated = await openRepo(file);
      try {
        // The legacy rows survive untouched.
        expect(updated.repo.get('theme')).toBe('dark');
        expect(updated.repo.get('lang')).toBe('es');
        expect(updated.repo.get('mode')).toBe('work');
        // The new keys were never written by the legacy build.
        expect(updated.repo.get('zoom')).toBeNull();
        expect(updated.repo.get('sidebarWidth')).toBeNull();
        expect(updated.repo.get('sidebarCollapsed')).toBeNull();
        // New keys round-trip next to the legacy rows.
        updated.repo.set('zoom', 125);
        updated.repo.set('sidebarWidth', 300);
        updated.repo.set('sidebarCollapsed', true);
        updated.repo.set('motion', 'reduced');
        expect(updated.repo.get('zoom')).toBe(125);
        expect(updated.repo.get('sidebarWidth')).toBe(300);
        expect(updated.repo.get('sidebarCollapsed')).toBe(true);
        expect(updated.repo.get('motion')).toBe('reduced');
        // Re-opening still reports no pending migration.
        expect(migrate(updated.driver).applied).toEqual([]);
      } finally {
        updated.driver.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
