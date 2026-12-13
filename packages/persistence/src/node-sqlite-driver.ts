import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver } from './driver';

type SqlInputValue = string | number | bigint | null | Uint8Array;

export class NodeSqliteDriver implements SqlDriver {
  readonly backend = 'node-sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // Connection guarantees equivalent to the better-sqlite3 backend
    // (independent review H05): foreign keys ON (R1 relies on ON DELETE
    // CASCADE: threads→messages/runs, runs→run_steps; node:sqlite defaults
    // them OFF per connection), WAL journal mode and a busy wait matching
    // better-sqlite3's 5000 ms default handler.
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA journal_mode = WAL');
    // Deleted content is overwritten in the pages it frees (E11.1a).
    this.db.exec('PRAGMA secure_delete = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: readonly unknown[] = []): void {
    this.db.prepare(sql).run(...(params as SqlInputValue[]));
  }

  all<T>(sql: string, params: readonly unknown[] = []): T[] {
    return this.db.prepare(sql).all(...(params as SqlInputValue[])) as T[];
  }

  get<T>(sql: string, params: readonly unknown[] = []): T | undefined {
    return this.db.prepare(sql).get(...(params as SqlInputValue[])) as T | undefined;
  }

  close(): void {
    this.db.close();
  }
}
