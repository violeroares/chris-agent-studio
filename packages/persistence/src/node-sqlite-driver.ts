import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver } from './driver';

type SqlInputValue = string | number | bigint | null | Uint8Array;

export class NodeSqliteDriver implements SqlDriver {
  readonly backend = 'node-sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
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
