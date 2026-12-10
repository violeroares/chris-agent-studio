import BetterSqlite3 from 'better-sqlite3';
import type { SqlDriver } from './driver';

export class BetterSqlite3Driver implements SqlDriver {
  readonly backend = 'better-sqlite3' as const;
  private readonly db: BetterSqlite3.Database;

  constructor(path: string) {
    this.db = new BetterSqlite3(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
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
