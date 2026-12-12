import { permissionLayerSchema, type PermissionLayer, type PermissionScope } from '@cas/protocol';
import type { SqlDriver } from './driver';

/** The permission layers the user configured. `global` uses an empty target. */
export class PermissionSettingsRepository {
  constructor(private readonly driver: SqlDriver) {}

  /** A row that cannot be read counts as not configured: everything then asks. */
  get(scope: PermissionScope, targetId = ''): PermissionLayer {
    const row = this.driver.get<{ layer_json: string }>(
      'SELECT layer_json FROM permission_settings WHERE scope = ? AND target_id = ?',
      [scope, targetId],
    );
    if (row === undefined) return {};
    try {
      return permissionLayerSchema.parse(JSON.parse(row.layer_json));
    } catch {
      return {};
    }
  }

  set(scope: PermissionScope, targetId: string, layer: PermissionLayer, now: number = Date.now()): void {
    this.driver.run(
      `INSERT INTO permission_settings (scope, target_id, layer_json, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (scope, target_id) DO UPDATE SET layer_json = excluded.layer_json, updated_at = excluded.updated_at`,
      [scope, targetId, JSON.stringify(layer), now],
    );
  }
}
