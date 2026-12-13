import { describe, expect, it } from 'vitest';
import { CONVERSATION_INVENTORY } from './conversation-inventory';
import { createSqlDriver } from './factory';
import { migrate } from './migrator';

describe('conversation content inventory (E11.1a)', () => {
  it('classifies every text column of the schema, so a new one cannot be left out of deletion', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    migrate(driver);
    try {
      const tables = driver.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'memories_fts%' ORDER BY name",
      );
      const actual = tables.flatMap(({ name }) =>
        driver
          .all<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('${name}')`)
          .filter((column) => !/INT|REAL/i.test(column.type))
          .map((column) => `${name}.${column.name}`),
      );
      const classified = Object.entries(CONVERSATION_INVENTORY).flatMap(([table, entry]) =>
        [...entry.purged, ...entry.kept].map((column) => `${table}.${column}`),
      );
      expect([...classified].sort()).toEqual([...actual].sort());
    } finally {
      driver.close();
    }
  });
});
