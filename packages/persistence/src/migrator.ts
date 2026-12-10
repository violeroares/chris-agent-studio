import type { SqlBackend, SqlDriver } from './driver';
import { CORE_MIGRATIONS, type SqlMigration } from './migrations';

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly backend: SqlBackend;
}

const ENSURE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);`;

export function migrate(
  driver: SqlDriver,
  migrations: readonly SqlMigration[] = CORE_MIGRATIONS,
): MigrationResult {
  driver.exec(ENSURE_TABLE_SQL);
  const rows = driver.all<{ id: string }>('SELECT id FROM schema_migrations');
  const appliedIds = new Set(rows.map((row) => row.id));
  const applied: string[] = [];
  for (const migration of migrations) {
    if (appliedIds.has(migration.id)) {
      continue;
    }
    driver.exec(migration.sql);
    driver.run('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', [
      migration.id,
      new Date().toISOString(),
    ]);
    applied.push(migration.id);
  }
  return { applied, backend: driver.backend };
}
