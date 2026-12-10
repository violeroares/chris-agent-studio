import { describe, expect, it } from 'vitest';
import { createSqlDriver } from './factory';

const betterSqlite3Available = await import('./better-sqlite3-driver')
  .then((mod) => {
    const driver = new mod.BetterSqlite3Driver(':memory:');
    driver.close();
    return true;
  })
  .catch(() => false);

describe('createSqlDriver (auto)', () => {
  it('returns a working driver regardless of which backend is available', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      expect(['better-sqlite3', 'node-sqlite']).toContain(driver.backend);
      driver.exec('CREATE TABLE smoke (v TEXT)');
      driver.run('INSERT INTO smoke (v) VALUES (?)', ['ok']);
      expect(driver.get<{ v: string }>('SELECT v FROM smoke')?.v).toBe('ok');
    } finally {
      driver.close();
    }
  });
});

describe('createSqlDriver (node-sqlite)', () => {
  it('works when requested explicitly', async () => {
    const driver = await createSqlDriver({ path: ':memory:', backend: 'node-sqlite' });
    try {
      expect(driver.backend).toBe('node-sqlite');
      driver.exec('CREATE TABLE t (a TEXT)');
    } finally {
      driver.close();
    }
  });
});

describe.skipIf(!betterSqlite3Available)('createSqlDriver (better-sqlite3 available)', () => {
  it('works when requested explicitly', async () => {
    const driver = await createSqlDriver({ path: ':memory:', backend: 'better-sqlite3' });
    try {
      expect(driver.backend).toBe('better-sqlite3');
      driver.exec('CREATE TABLE t (a TEXT)');
    } finally {
      driver.close();
    }
  });

  it('auto prefers better-sqlite3 (ADR-003)', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      expect(driver.backend).toBe('better-sqlite3');
    } finally {
      driver.close();
    }
  });
});

describe.skipIf(betterSqlite3Available)('createSqlDriver (better-sqlite3 unavailable)', () => {
  it('auto falls back to node-sqlite', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      expect(driver.backend).toBe('node-sqlite');
    } finally {
      driver.close();
    }
  });
});
