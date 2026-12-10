import { describe, expect, it } from 'vitest';
import { createSqlDriver, migrate } from './index';

describe('migrate', () => {
  it('applies the core migration once and records it', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      const first = migrate(driver);
      expect(first.applied).toContain('0001_init');
      const tables = driver
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .map((row) => row.name);
      expect(tables).toContain('settings');
      expect(tables).toContain('schema_migrations');
      const second = migrate(driver);
      expect(second.applied).toEqual([]);
      const rows = driver.all<{ id: string }>('SELECT id FROM schema_migrations');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe('0001_init');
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
