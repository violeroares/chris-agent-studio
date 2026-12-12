import { existsSync, renameSync, rmSync } from 'node:fs';
import type { SqlDriver } from './driver';
import { createSqlDriver } from './factory';
import { CORE_MIGRATIONS } from './migrations';
import { migrate } from './migrator';

/**
 * Migrations that must not run without a verified copy of the profile. The copy is named after the
 * first one pending: `.pre-0013` from R3, `.pre-0014` from a profile left in the middle of R3.1.
 */
const BACKUP_BEFORE = ['0013_r3_1_run_continuity', '0014_r3_1_call_access', '0015_r3_1_provenance'] as const;

export interface BackedUpMigrationResult {
  readonly applied: readonly string[];
  /** Where the copy was left; null when none was needed. */
  readonly backupPath: string | null;
}

function appliedMigrations(driver: SqlDriver): Set<string> {
  const table = driver.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
  if (table === undefined) {
    return new Set();
  }
  return new Set(driver.all<{ id: string }>('SELECT id FROM schema_migrations').map((row) => row.id));
}

function rowCounts(driver: SqlDriver): string {
  const tables = driver.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  return JSON.stringify(
    tables.map(({ name }) => [name, driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${name}"`)?.n ?? 0]),
  );
}

/** A name no earlier copy uses: a previous copy is never overwritten, valid or not. */
function freeName(path: string, suffix: string): string {
  let candidate = `${path}${suffix}`;
  for (let index = 2; existsSync(candidate); index += 1) {
    candidate = `${path}${suffix}-${String(index)}`;
  }
  return candidate;
}

/**
 * `VACUUM INTO` writes a consistent copy of the committed state, WAL content included, without
 * stopping the database. The copy is opened and checked before it gets its final name.
 */
async function copyDatabase(
  driver: SqlDriver,
  path: string,
  suffix: string,
  backend: SqlDriver['backend'],
): Promise<string> {
  const temporary = `${path}${suffix}.partial`;
  try {
    rmSync(temporary, { force: true });
    driver.run('VACUUM INTO ?', [temporary]);
    const copy = await createSqlDriver({ path: temporary, backend });
    try {
      const check = copy.get<{ integrity_check: string }>('PRAGMA integrity_check');
      if (check?.integrity_check !== 'ok') {
        throw new Error('integrity check of the copy failed');
      }
      if (rowCounts(copy) !== rowCounts(driver)) {
        throw new Error('the copy does not hold the same rows');
      }
    } finally {
      copy.close();
    }
    const target = freeName(path, suffix);
    renameSync(temporary, target);
    return target;
  } catch (error) {
    rmSync(temporary, { force: true });
    throw new Error('database backup failed; the migration was not run', { cause: error });
  }
}

/**
 * Migrates an on-disk profile. An existing installation is copied first and, if the copy cannot be
 * made and verified, nothing is migrated (MODELO-DATOS §4, R3.1-DISENO §0 bis D). A new profile
 * has nothing to lose and gets no copy. Recovery is manual: close the app and put the copy back in
 * place of the database, which discards everything written afterwards.
 */
export async function migrateWithBackup(
  driver: SqlDriver,
  path: string,
  backend: SqlDriver['backend'] = driver.backend,
): Promise<BackedUpMigrationResult> {
  const applied = appliedMigrations(driver);
  const pending = BACKUP_BEFORE.find((id) => !applied.has(id) && CORE_MIGRATIONS.some((migration) => migration.id === id));
  const backupPath =
    applied.size > 0 && pending !== undefined
      ? await copyDatabase(driver, path, `.pre-${pending.slice(0, 4)}`, backend)
      : null;
  return { applied: migrate(driver).applied, backupPath };
}
