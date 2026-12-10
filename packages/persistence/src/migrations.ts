export interface SqlMigration {
  readonly id: string;
  readonly sql: string;
}

/**
 * R0 baseline migration. Embedded as TS constants (not runtime .sql files) so the
 * Core Host bundle stays self-contained under electron-vite/asar packaging.
 * See docs/desarrollo/R0-PROGRESO.md (decision R0-D4).
 */
export const CORE_MIGRATIONS: readonly SqlMigration[] = [
  {
    id: '0001_init',
    sql: `CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`,
  },
];
