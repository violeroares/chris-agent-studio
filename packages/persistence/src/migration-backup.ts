import { existsSync, renameSync, rmSync } from 'node:fs';
import type { SqlDriver } from './driver';
import { createSqlDriver } from './factory';
import { CORE_MIGRATIONS } from './migrations';
import { migrate } from './migrator';

/** The first migration that must not run without a verified copy of the profile. */
const BACKUP_BEFORE = '0013_r3_1_run_continuity';
const BACKUP_SUFFIX = '.pre-0013';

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
function freeName(path: string): string {
  let candidate = `${path}${BACKUP_SUFFIX}`;
  for (let index = 2; existsSync(candidate); index += 1) {
    candidate = `${path}${BACKUP_SUFFIX}-${String(index)}`;
  }
  return candidate;
}

/**
 * `VACUUM INTO` writes a consistent copy of the committed state, WAL content included, without
 * stopping the database. The copy is opened and checked before it gets its final name.
 */
async function copyDatabase(driver: SqlDriver, path: string, backend: SqlDriver['backend']): Promise<string> {
  const temporary = `${path}${BACKUP_SUFFIX}.partial`;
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
    const target = freeName(path);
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
  const pending = CORE_MIGRATIONS.some((migration) => migration.id === BACKUP_BEFORE && !applied.has(migration.id));
  const backupPath = applied.size > 0 && pending ? await copyDatabase(driver, path, backend) : null;
  return { applied: migrate(driver).applied, backupPath };
}
