import { CasError, settingsValueSchemas, type SettingsKey, type SettingsValue } from '@cas/protocol';
import type { SqlDriver } from './driver';

const SELECT_SQL = 'SELECT value FROM settings WHERE key = ?';
const UPSERT_SQL = `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;

export class SettingsRepository {
  constructor(private readonly driver: SqlDriver) {}

  get(key: SettingsKey): SettingsValue | null {
    const row = this.driver.get<{ value: string }>(SELECT_SQL, [key]);
    if (row === undefined) {
      return null;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(row.value);
    } catch {
      throw new CasError('E_INTERNAL', `setting "${key}" holds a malformed value`);
    }
    const parsed = settingsValueSchemas[key].safeParse(raw);
    if (!parsed.success) {
      throw new CasError('E_VALIDATION', `setting "${key}" holds an invalid value`, parsed.error.issues);
    }
    return parsed.data;
  }

  set(key: SettingsKey, value: SettingsValue): void {
    const parsed = settingsValueSchemas[key].safeParse(value);
    if (!parsed.success) {
      throw new CasError('E_VALIDATION', `invalid value for setting "${key}"`, parsed.error.issues);
    }
    this.driver.run(UPSERT_SQL, [key, JSON.stringify(parsed.data), new Date().toISOString()]);
  }
}
