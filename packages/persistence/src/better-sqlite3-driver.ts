import BetterSqlite3 from 'better-sqlite3';
import type { SqlDriver } from './driver';

/**
 * H05 availability probe: proves the native binding can actually load
 * WITHOUT touching the target database. better-sqlite3 resolves the addon
 * inside the constructor (getBinding), so importing the module alone proves
 * nothing: a missing or corrupt binary only fails at `new BetterSqlite3(...)`.
 * A throwaway in-memory database exercises exactly that load path; a failure
 * here is a binding availability problem — the only case the factory 'auto'
 * mode falls back for — while a later failure over the real path is a storage
 * error that propagates verbatim.
 */
export function probeBetterSqlite3Binding(): void {
  const probe = new BetterSqlite3(':memory:');
  probe.close();
}

export class BetterSqlite3Driver implements SqlDriver {
  readonly backend = 'better-sqlite3' as const;
  private readonly db: BetterSqlite3.Database;

  constructor(path: string) {
    this.db = new BetterSqlite3(path);
    // Connection guarantees verified equivalent across both drivers
    // (independent review H05): WAL journal, foreign keys ON and an explicit
    // busy wait. better-sqlite3's `timeout` option already defaults to
    // 5000 ms; the pragma makes the guarantee observable per connection.
    this.db.pragma('journal_mode = WAL');
    // Deleted content is overwritten in the pages it frees (E11.1a).
    this.db.pragma('secure_delete = ON');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: readonly unknown[] = []): void {
    this.db.prepare(sql).run(...(params as never[]));
  }

  all<T>(sql: string, params: readonly unknown[] = []): T[] {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }

  get<T>(sql: string, params: readonly unknown[] = []): T | undefined {
    return this.db.prepare(sql).get(...(params as never[])) as T | undefined;
  }

  close(): void {
    this.db.close();
  }
}
