import type { SqlDriver } from './driver';

/**
 * Minimal transaction helper (MODELO-DATOS.md §5: user message + run
 * creation in the same transaction). Uses BEGIN IMMEDIATE to take the write
 * lock up front (WAL mode, single writer connection), committing on success
 * and rolling back on any thrown error (the original error is preserved).
 *
 * R1 scope: synchronous, no nesting. Nested calls are the caller's
 * responsibility (a future stage may add savepoints if needed).
 */
export function withTransaction<T>(driver: SqlDriver, work: () => T): T {
  driver.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    driver.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      driver.exec('ROLLBACK');
    } catch {
      // Keep the original error; rollback failure is secondary.
    }
    throw error;
  }
}