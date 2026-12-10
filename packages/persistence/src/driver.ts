export type SqlBackend = 'better-sqlite3' | 'node-sqlite';

export interface SqlDriver {
  readonly backend: SqlBackend;
  exec(sql: string): void;
  run(sql: string, params?: readonly unknown[]): void;
  all<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): T[];
  get<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): T | undefined;
  close(): void;
}
