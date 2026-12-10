import {
  CasError,
  newEntityId,
  providerBaseUrlSchema,
  providerDtoSchema,
  providerKindSchema,
  providerLocationSchema,
  providerSettingsObjectSchema,
  providerSettingsSchema,
  type ProviderDTO,
  type ProviderKind,
  type ProviderLocation,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { toIso } from './row-helpers';

interface ProviderRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly location: string;
  readonly base_url: string;
  readonly credential_id: string | null;
  readonly credential_hint: string | null;
  readonly settings_json: string | null;
  readonly enabled: number;
  readonly created_at: number;
  readonly updated_at: number;
}

const PROVIDER_SELECT = `SELECT p.id, p.kind, p.name, p.location, p.base_url, p.credential_id,
  c.hint AS credential_hint, p.settings_json, p.enabled, p.created_at, p.updated_at
FROM providers p LEFT JOIN credentials c ON c.id = p.credential_id`;

/**
 * Per-provider defaults applied when building a ModelRequest (R1 subset).
 * Properties accept `undefined` to match the zod-inferred shape under
 * `exactOptionalPropertyTypes` (the schema fields are all `.optional()`).
 */
export interface ProviderSettings {
  readonly maxOutputTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly reasoningBudgetTokens?: number | undefined;
}

export interface ProviderCreateInput {
  readonly kind: ProviderKind;
  readonly name: string;
  readonly location: ProviderLocation;
  readonly baseUrl: string;
  readonly settings?: ProviderSettings | null;
  readonly enabled?: boolean;
  readonly credentialId?: string | null;
}

export interface ProviderUpdateInput {
  readonly kind?: ProviderKind;
  readonly name?: string;
  readonly location?: ProviderLocation;
  readonly baseUrl?: string;
  readonly settings?: ProviderSettings | null;
  readonly enabled?: boolean;
  readonly credentialId?: string | null;
}

function parseSettingsColumn(raw: string | null): Record<string, unknown> {
  if (raw === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CasError('E_INTERNAL', 'provider row holds malformed settings');
  }
  const result = providerSettingsObjectSchema.safeParse(parsed);
  if (!result.success) {
    throw new CasError('E_VALIDATION', 'provider row holds invalid settings', result.error.issues);
  }
  return result.data;
}

function toDto(row: ProviderRow): ProviderDTO {
  const parsed = providerDtoSchema.safeParse({
    id: row.id,
    kind: providerKindSchema.parse(row.kind),
    name: row.name,
    location: providerLocationSchema.parse(row.location),
    baseUrl: row.base_url,
    credentialId: row.credential_id,
    credentialHint: row.credential_hint,
    settings: parseSettingsColumn(row.settings_json),
    enabled: row.enabled === 1,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'provider row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists provider configuration (MODELO-DATOS.md §3, PROVEEDORES-Y-MOTORES
 * §7). The renderer only ever sees `credentialId` + a 4-char `hint` — never
 * secret material. `baseUrl` is validated (absolute http(s), no embedded
 * credentials/query/fragment) on write. Settings are part of the DTO since
 * block 4 (the settings UI edits them); the runtime keeps reading them via
 * `getSettings`.
 */
export class ProviderRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: ProviderCreateInput): ProviderDTO {
    const now = Date.now();
    const id = newEntityId('prv', now);
    const kind = providerKindSchema.parse(input.kind);
    const location = providerLocationSchema.parse(input.location);
    const baseUrl = providerBaseUrlSchema.parse(input.baseUrl);
    const settings = input.settings == null ? null : providerSettingsSchema.parse(input.settings);
    this.driver.run(
      `INSERT INTO providers (id, kind, name, location, base_url, credential_id, settings_json,
         enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        kind,
        input.name,
        location,
        baseUrl,
        input.credentialId ?? null,
        settings === null ? null : JSON.stringify(settings),
        input.enabled === false ? 0 : 1,
        now,
        now,
      ],
    );
    return this.getOrThrow(id);
  }

  list(): ProviderDTO[] {
    const rows = this.driver.all<ProviderRow>(`${PROVIDER_SELECT} ORDER BY p.created_at ASC`);
    return rows.map(toDto);
  }

  get(providerId: string): ProviderDTO | null {
    const row = this.driver.get<ProviderRow>(`${PROVIDER_SELECT} WHERE p.id = ?`, [providerId]);
    return row === undefined ? null : toDto(row);
  }

  private getOrThrow(providerId: string): ProviderDTO {
    const provider = this.get(providerId);
    if (provider === null) {
      throw new CasError('E_INTERNAL', `provider "${providerId}" was not persisted`);
    }
    return provider;
  }

  /** Per-provider defaults for building ModelRequests (internal to the runtime). */
  getSettings(providerId: string): ProviderSettings | null {
    const row = this.driver.get<{ settings_json: string | null }>(
      'SELECT settings_json FROM providers WHERE id = ?',
      [providerId],
    );
    if (row === undefined || row.settings_json === null) {
      return null;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(row.settings_json);
    } catch {
      throw new CasError('E_INTERNAL', `provider "${providerId}" holds malformed settings`);
    }
    const parsed = providerSettingsSchema.safeParse(raw);
    if (!parsed.success || parsed.data === undefined) {
      throw new CasError('E_VALIDATION', `provider "${providerId}" holds invalid settings`, parsed.error?.issues);
    }
    return parsed.data;
  }

  update(providerId: string, input: ProviderUpdateInput): ProviderDTO {
    const now = Date.now();
    const sets: string[] = ['updated_at = MAX(updated_at + 1, ?)'];
    const params: unknown[] = [now];
    if (input.kind !== undefined) {
      sets.push('kind = ?');
      params.push(providerKindSchema.parse(input.kind));
    }
    if (input.name !== undefined) {
      sets.push('name = ?');
      params.push(input.name);
    }
    if (input.location !== undefined) {
      sets.push('location = ?');
      params.push(providerLocationSchema.parse(input.location));
    }
    if (input.baseUrl !== undefined) {
      sets.push('base_url = ?');
      params.push(providerBaseUrlSchema.parse(input.baseUrl));
    }
    if (input.settings !== undefined) {
      sets.push('settings_json = ?');
      const settings = input.settings === null ? null : providerSettingsSchema.parse(input.settings);
      params.push(settings === null ? null : JSON.stringify(settings));
    }
    if (input.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(input.enabled ? 1 : 0);
    }
    if (input.credentialId !== undefined) {
      sets.push('credential_id = ?');
      params.push(input.credentialId);
    }
    params.push(providerId);
    this.driver.run(`UPDATE providers SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getOrThrow(providerId);
  }

  /** Hard delete; the models FK cascades, linked credentials are unlinked. */
  delete(providerId: string): void {
    this.driver.run('DELETE FROM providers WHERE id = ?', [providerId]);
  }
}