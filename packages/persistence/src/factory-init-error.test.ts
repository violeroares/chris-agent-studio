import { describe, expect, it, vi } from 'vitest';
import { CasError } from '@cas/protocol';
import { createSqlDriver } from './factory';

// H05: the backend module loads AND its native binding probe passes, but
// constructing the driver over the database fails. This is a real storage
// error: the auto fallback must NOT mask it by silently switching to
// node:sqlite.
vi.mock('./better-sqlite3-driver.js', () => ({
  probeBetterSqlite3Binding: () => undefined,
  BetterSqlite3Driver: class {
    constructor() {
      throw new Error('simulated disk failure');
    }
  },
}));

describe('createSqlDriver: backend loads but fails to open the database (H05)', () => {
  it('auto propagates the typed initialization error instead of falling back', async () => {
    let caught: unknown;
    try {
      await createSqlDriver({ path: ':memory:' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CasError);
    const casError = caught as CasError;
    expect(casError.code).toBe('E_INTERNAL');
    expect(casError.message).toContain('better-sqlite3 failed to initialize the database');
    expect(casError.details).toMatchObject({
      backend: 'better-sqlite3',
      cause: 'simulated disk failure',
    });
  });

  it('an explicit backend request surfaces the same typed initialization error', async () => {
    let caught: unknown;
    try {
      await createSqlDriver({ path: ':memory:', backend: 'better-sqlite3' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CasError);
    const casError = caught as CasError;
    expect(casError.code).toBe('E_INTERNAL');
    expect(casError.message).toContain('failed to initialize the database');
    expect(casError.message).not.toContain('unavailable');
  });
});