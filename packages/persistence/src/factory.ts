import { CasError } from '@cas/protocol';
import type { SqlBackend, SqlDriver } from './driver';

export interface CreateSqlDriverOptions {
  /** Filesystem path or ':memory:' for tests. */
  path: string;
  /** Defaults to 'auto': prefer better-sqlite3 (ADR-003), fall back to node:sqlite. */
  backend?: 'better-sqlite3' | 'node-sqlite' | 'auto';
}

type DriverCtor = new (path: string) => SqlDriver;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Loads a backend's driver module WITHOUT constructing it over the target
 * database, then probes the native binding (H05 audit): better-sqlite3
 * resolves the addon inside the constructor, so a module import alone does
 * not prove availability. A load or binding failure is a backend
 * *availability* problem and the only case in which 'auto' may fall back to
 * the other backend; a failure over the real database path stays a storage
 * error and propagates verbatim.
 */
async function loadBetterSqlite3(): Promise<DriverCtor> {
  const mod = await import('./better-sqlite3-driver.js');
  mod.probeBetterSqlite3Binding();
  return mod.BetterSqlite3Driver;
}

async function loadNodeSqlite(): Promise<DriverCtor> {
  const { NodeSqliteDriver } = await import('./node-sqlite-driver.js');
  return NodeSqliteDriver;
}

/**
 * Constructs a driver over an already-loaded module. A failure here is a real
 * database open/initialization error (corrupt file, permissions, disk): it is
 * surfaced verbatim and never masked by the fallback (H05).
 */
function construct(backend: SqlBackend, path: string, Ctor: DriverCtor): SqlDriver {
  try {
    return new Ctor(path);
  } catch (error) {
    throw new CasError('E_INTERNAL', `${backend} failed to initialize the database`, {
      backend,
      cause: messageOf(error),
    });
  }
}

/**
 * Driver modules are loaded through dynamic import() so that a backend that
 * cannot load only fails when it is actually requested, preserving the
 * ADR-003 auto-fallback. Async because module loading is asynchronous in ESM
 * contexts (Vitest) as well.
 */
export async function createSqlDriver(options: CreateSqlDriverOptions): Promise<SqlDriver> {
  const backend = options.backend ?? 'auto';
  if (backend === 'better-sqlite3') {
    let Ctor: DriverCtor;
    try {
      Ctor = await loadBetterSqlite3();
    } catch (error) {
      throw new CasError('E_INTERNAL', 'better-sqlite3 backend is unavailable', {
        cause: messageOf(error),
      });
    }
    return construct('better-sqlite3', options.path, Ctor);
  }
  if (backend === 'node-sqlite') {
    let Ctor: DriverCtor;
    try {
      Ctor = await loadNodeSqlite();
    } catch (error) {
      throw new CasError('E_INTERNAL', 'node:sqlite backend is unavailable', {
        cause: messageOf(error),
      });
    }
    return construct('node-sqlite', options.path, Ctor);
  }
  // auto (ADR-003): prefer better-sqlite3; fall back to node:sqlite only when
  // the backend is NOT available — its module cannot load or its native
  // binding cannot load (H05 audit + audit probe). An available backend that
  // fails to open the database is a real storage error and propagates
  // without fallback.
  let betterCtor: DriverCtor | null = null;
  let betterLoadError: unknown;
  try {
    betterCtor = await loadBetterSqlite3();
  } catch (error) {
    betterLoadError = error;
  }
  if (betterCtor !== null) {
    return construct('better-sqlite3', options.path, betterCtor);
  }
  let nodeCtor: DriverCtor;
  try {
    nodeCtor = await loadNodeSqlite();
  } catch (error) {
    throw new CasError('E_INTERNAL', 'no SQLite backend available', {
      betterSqlite3: messageOf(betterLoadError),
      nodeSqlite: messageOf(error),
    });
  }
  return construct('node-sqlite', options.path, nodeCtor);
}