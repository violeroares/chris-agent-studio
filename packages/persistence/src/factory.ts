import { CasError } from '@cas/protocol';
import type { SqlDriver } from './driver';

export interface CreateSqlDriverOptions {
  /** Filesystem path or ':memory:' for tests. */
  path: string;
  /** Defaults to 'auto': prefer better-sqlite3 (ADR-003), fall back to node:sqlite. */
  backend?: 'better-sqlite3' | 'node-sqlite' | 'auto';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Driver modules are loaded through dynamic import() so that a backend that
 * cannot load (broken native binding, missing builtin) only fails when it is
 * actually requested, preserving the ADR-003 auto-fallback. Async because
 * module loading is asynchronous in ESM contexts (Vitest) as well.
 */
export async function createSqlDriver(options: CreateSqlDriverOptions): Promise<SqlDriver> {
  const backend = options.backend ?? 'auto';
  if (backend === 'better-sqlite3') {
    try {
      const { BetterSqlite3Driver } = await import('./better-sqlite3-driver.js');
      return new BetterSqlite3Driver(options.path);
    } catch (error) {
      throw new CasError('E_INTERNAL', 'better-sqlite3 backend is unavailable', {
        cause: messageOf(error),
      });
    }
  }
  if (backend === 'node-sqlite') {
    try {
      const { NodeSqliteDriver } = await import('./node-sqlite-driver.js');
      return new NodeSqliteDriver(options.path);
    } catch (error) {
      throw new CasError('E_INTERNAL', 'node:sqlite backend is unavailable', {
        cause: messageOf(error),
      });
    }
  }
  let betterSqlite3Error: unknown;
  try {
    const { BetterSqlite3Driver } = await import('./better-sqlite3-driver.js');
    return new BetterSqlite3Driver(options.path);
  } catch (error) {
    betterSqlite3Error = error;
  }
  try {
    const { NodeSqliteDriver } = await import('./node-sqlite-driver.js');
    return new NodeSqliteDriver(options.path);
  } catch (error) {
    throw new CasError('E_INTERNAL', 'no SQLite backend available', {
      betterSqlite3: messageOf(betterSqlite3Error),
      nodeSqlite: messageOf(error),
    });
  }
}
