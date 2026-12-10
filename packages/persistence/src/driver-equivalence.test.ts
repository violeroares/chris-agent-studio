import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createSqlDriver } from './factory';
import type { SqlDriver } from './driver';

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

const workDir = mkdtempSync(join(tmpdir(), 'cas-driver-equiv-'));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe.each(AVAILABLE_BACKENDS)('connection guarantees (%s, H05)', (backend) => {
  it('applies WAL, foreign keys and a busy wait on a file database', async () => {
    const path = join(workDir, `guarantees-${backend}.db`);
    const driver = await createSqlDriver({ path, backend });
    try {
      expect(driver.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal');
      expect(driver.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys).toBe(1);
      // SQLite reports the busy wait under the `timeout` column name.
      expect(driver.get<{ timeout: number }>('PRAGMA busy_timeout')?.timeout).toBe(5000);
    } finally {
      driver.close();
    }
    // WAL is a persistent file property: a reopen keeps it.
    const reopened = await createSqlDriver({ path, backend });
    try {
      expect(reopened.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal');
    } finally {
      reopened.close();
    }
  });

  it('enforces foreign keys and ON DELETE CASCADE identically', async () => {
    const path = join(workDir, `cascade-${backend}.db`);
    const driver = await createSqlDriver({ path, backend });
    try {
      driver.exec(
        `CREATE TABLE parent (id TEXT PRIMARY KEY);
         CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id) ON DELETE CASCADE);`,
      );
      driver.run("INSERT INTO parent (id) VALUES ('p1')");
      driver.run("INSERT INTO child (id, parent_id) VALUES ('c1', 'p1')");
      // Foreign keys are ON: an orphan child is rejected on both backends.
      expect(() =>
        driver.run("INSERT INTO child (id, parent_id) VALUES ('c2', 'missing')"),
      ).toThrow();
      driver.run("DELETE FROM parent WHERE id = 'p1'");
      const rows = driver.all<{ id: string }>('SELECT id FROM child');
      expect(rows).toHaveLength(0);
    } finally {
      driver.close();
    }
  });
});