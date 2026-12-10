import { describe, expect, it, vi } from 'vitest';
import { CasError } from '@cas/protocol';
import { createSqlDriver } from './factory';

vi.mock('better-sqlite3', () => {
  throw new Error('simulated native binding failure');
});

describe('createSqlDriver with better-sqlite3 failing to load', () => {
  it('auto falls back to node:sqlite', async () => {
    const driver = await createSqlDriver({ path: ':memory:' });
    try {
      expect(driver.backend).toBe('node-sqlite');
      driver.exec('CREATE TABLE fallback_probe (v TEXT)');
      driver.run('INSERT INTO fallback_probe (v) VALUES (?)', ['ok']);
      expect(driver.get<{ v: string }>('SELECT v FROM fallback_probe')?.v).toBe('ok');
    } finally {
      driver.close();
    }
  });

  it('fails with a typed CasError when better-sqlite3 is requested explicitly', async () => {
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
    expect(casError.details).toBeDefined();
  });
});
