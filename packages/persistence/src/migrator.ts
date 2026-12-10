import type { SqlBackend, SqlDriver } from './driver';
import { CORE_MIGRATIONS, type SqlMigration } from './migrations';
import { withTransaction } from './transaction';

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly backend: SqlBackend;
}

const ENSURE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);`;

/**
 * Applies pending migrations (ADR-036). Each migration and its registration
 * run inside a single transaction (independent review H02): the already-applied
 * check is re-run inside the protected section, the migration SQL and the
 * schema_migrations INSERT commit together, and a failure anywhere inside the
 * section rolls back both the partial schema changes and the registration.
 * Migrations are forward-only and their SQL must not contain transaction
 * control statements (BEGIN/COMMIT/ROLLBACK).
 */
export function migrate(
  driver: SqlDriver,
  migrations: readonly SqlMigration[] = CORE_MIGRATIONS,
): MigrationResult {
  driver.exec(ENSURE_TABLE_SQL);
  const applied: string[] = [];
  for (const migration of migrations) {
    withTransaction(driver, () => {
      const existing = driver.get<{ id: string }>(
        'SELECT id FROM schema_migrations WHERE id = ?',
        [migration.id],
      );
      if (existing !== undefined) {
        return;
      }
      driver.exec(migration.sql);
      driver.run('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', [
        migration.id,
        new Date().toISOString(),
      ]);
      applied.push(migration.id);
    });
  }
  return { applied, backend: driver.backend };
}