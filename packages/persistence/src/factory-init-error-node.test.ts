import { describe, expect, it, vi } from 'vitest';
import { CasError } from '@cas/protocol';
import { createSqlDriver } from './factory';

// H05 (node:sqlite side): the module loads but the driver fails to open the
// database — a real storage error, distinct from backend unavailability.
vi.mock('./node-sqlite-driver.js', () => ({
  NodeSqliteDriver: class {
    constructor() {
      throw new Error('simulated node:sqlite failure');
    }
  },
}));

const betterSqlite3Available = await import('./better-sqlite3-driver')
  .then((mod) => {
    const driver = new mod.BetterSqlite3Driver(':memory:');
    driver.close();
    return true;
  })
  .catch(() => false);

describe('createSqlDriver: node:sqlite loads but fails to open the database (H05)', () => {
  it('an explicit node-sqlite request surfaces a typed initialization error', async () => {
    let caught: unknown;
    try {
      await createSqlDriver({ path: ':memory:', backend: 'node-sqlite' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CasError);
    const casError = caught as CasError;
    expect(casError.code).toBe('E_INTERNAL');
    expect(casError.message).toContain('node-sqlite failed to initialize the database');
    expect(casError.details).toMatchObject({
      backend: 'node-sqlite',
      cause: 'simulated node:sqlite failure',
    });
  });

  it.skipIf(!betterSqlite3Available)(
    'auto still prefers better-sqlite3 when it loads (the mocked node driver is never used)',
    async () => {
      const driver = await createSqlDriver({ path: ':memory:' });
      try {
        expect(driver.backend).toBe('better-sqlite3');
      } finally {
        driver.close();
      }
    },
  );
});