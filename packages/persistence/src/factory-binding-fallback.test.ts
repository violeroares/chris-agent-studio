import { describe, expect, it, vi } from 'vitest';
import { CasError } from '@cas/protocol';
import { createSqlDriver } from './factory';

// H05 audit: the driver module imports successfully, but the native binding
// probe fails (better-sqlite3 resolves the addon inside the constructor, so
// the import alone proves nothing). A binding failure IS an availability
// problem: 'auto' must fall back to node:sqlite, and an explicit request
// must surface "unavailable" — never a database initialization error.
vi.mock('./better-sqlite3-driver.js', () => ({
  probeBetterSqlite3Binding: () => {
    throw new Error('simulated native binding failure');
  },
  BetterSqlite3Driver: class {
    constructor() {
      throw new Error('the constructor must never run when the binding is broken');
    }
  },
}));

describe('createSqlDriver: binding failure with a healthy module import (H05 audit)', () => {
  it('auto falls back to node:sqlite when the binding probe fails', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      expect(driver.backend).toBe('node-sqlite');
      driver.exec('CREATE TABLE binding_probe (v TEXT)');
      driver.run('INSERT INTO binding_probe (v) VALUES (?)', ['ok']);
      expect(driver.get<{ v: string }>('SELECT v FROM binding_probe')?.v).toBe('ok');
    } finally {
      driver.close();
    }
  });

  it('an explicit better-sqlite3 request reports unavailability, not an init error', async () => {
    let caught: unknown;
    try {
      await createSqlDriver({ path: ':memory:', backend: 'better-sqlite3' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CasError);
    const casError = caught as CasError;
    expect(casError.code).toBe('E_INTERNAL');
    expect(casError.message).toContain('better-sqlite3');
    expect(casError.message).toContain('unavailable');
    expect(casError.message).not.toContain('failed to initialize');
    expect(casError.details).toMatchObject({
      cause: 'simulated native binding failure',
    });
  });
});