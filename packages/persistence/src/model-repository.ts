import {
  CasError,
  modelInfoSchema,
  providerModelSchema,
  reasoningEffortSchema,
  type ModelInfo,
  type ProviderModel,
  type ReasoningEffort,
} from '@cas/protocol';
import type { SqlDriver } from './driver';

interface ModelRow {
  readonly provider_id: string;
  readonly model_id: string;
  readonly info_json: string;
  readonly source: string;
  readonly discovered_at: number;
  readonly user_overrides_json: string | null;
}

const MODEL_COLUMNS = `provider_id, model_id, info_json, source, discovered_at, user_overrides_json`;

/** User overrides of provider-reported limits (MODELO-DATOS.md §3). */
export interface ModelOverrides {
  readonly contextWindow?: number | null;
  readonly maxOutputTokens?: number | null;
  /** R3: the user's decision on tool calling for this model; absent = the provider kind decides. */
  readonly toolCalling?: boolean | null;
  readonly temperature?: number | null;
  readonly topP?: number | null;
  readonly keepAliveSeconds?: number | null;
  /** The person's default reasoning effort for this model (MOD-01). */
  readonly reasoningEffort?: ReasoningEffort | null;
}

export interface ModelUpsertInput {
  readonly providerId: string;
  readonly model: ModelInfo;
  readonly overrides?: ModelOverrides | null;
  readonly discoveredAt?: number;
}

function parseOverrides(json: string | null): ModelOverrides {
  if (json === null) {
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new CasError('E_INTERNAL', 'model row holds malformed user overrides');
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new CasError('E_VALIDATION', 'model user overrides must be an object');
  }
  const record = raw as Record<string, unknown>;
  const result: { -readonly [Key in keyof ModelOverrides]: ModelOverrides[Key] } = {};
  for (const key of ['temperature', 'topP', 'keepAliveSeconds'] as const) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  const effort = record['reasoningEffort'];
  if (typeof effort === 'string' && reasoningEffortSchema.safeParse(effort).success) {
    result.reasoningEffort = effort as ReasoningEffort;
  }
  const cw = record['contextWindow'];
  const mo = record['maxOutputTokens'];
  const tc = record['toolCalling'];
  if (typeof tc === 'boolean') {
    result.toolCalling = tc;
  }
  if (typeof cw === 'number' && Number.isInteger(cw) && cw > 0) {
    result.contextWindow = cw;
  } else if (cw === null) {
    result.contextWindow = null;
  }
  if (typeof mo === 'number' && Number.isInteger(mo) && mo > 0) {
    result.maxOutputTokens = mo;
  } else if (mo === null) {
    result.maxOutputTokens = null;
  }
  return result;
}

function toProviderModel(row: ModelRow): ProviderModel {
  let infoRaw: unknown;
  try {
    infoRaw = JSON.parse(row.info_json);
  } catch {
    throw new CasError('E_INTERNAL', 'model row holds malformed info');
  }
  const infoParsed = modelInfoSchema.safeParse(infoRaw);
  if (!infoParsed.success) {
    throw new CasError('E_VALIDATION', 'model info failed schema validation', infoParsed.error.issues);
  }
  const overrides = parseOverrides(row.user_overrides_json);
  const parsed = providerModelSchema.safeParse({
    ...infoParsed.data,
    providerId: row.provider_id,
    contextWindowOverride: overrides.contextWindow ?? null,
    maxOutputTokensOverride: overrides.maxOutputTokens ?? null,
    toolCallingOverride: overrides.toolCalling ?? null,
    temperatureOverride: overrides.temperature ?? null,
    topPOverride: overrides.topP ?? null,
    keepAliveSecondsOverride: overrides.keepAliveSeconds ?? null,
    reasoningEffortOverride: overrides.reasoningEffort ?? null,
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'model row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists the models discovered per provider (MODELO-DATOS.md §3). Models
 * are keyed by (provider_id, model_id). `info_json` holds the provider-reported
 * ModelInfo; `user_overrides_json` holds optional user limits that take
 * precedence at request-build time (CONTEXTO-Y-MEMORIA §3).
 */
export class ModelRepository {
  constructor(private readonly driver: SqlDriver) {}

  upsert(input: ModelUpsertInput): void {
    const model = modelInfoSchema.parse(input.model);
    const overrides = input.overrides === undefined ? null : input.overrides;
    this.driver.run(
      `INSERT INTO models (provider_id, model_id, info_json, source, discovered_at, user_overrides_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider_id, model_id) DO UPDATE SET
         info_json = excluded.info_json,
         source = excluded.source,
         discovered_at = excluded.discovered_at,
         user_overrides_json = COALESCE(excluded.user_overrides_json, models.user_overrides_json)`,
      [
        input.providerId,
        model.id,
        JSON.stringify(model),
        model.source,
        input.discoveredAt ?? Date.now(),
        overrides === null ? null : JSON.stringify(overrides),
      ],
    );
  }

  list(providerId?: string): ProviderModel[] {
    const sql =
      providerId === undefined
        ? `SELECT ${MODEL_COLUMNS} FROM models ORDER BY provider_id ASC, model_id ASC`
        : `SELECT ${MODEL_COLUMNS} FROM models WHERE provider_id = ? ORDER BY model_id ASC`;
    const rows = providerId === undefined ? this.driver.all<ModelRow>(sql) : this.driver.all<ModelRow>(sql, [providerId]);
    return rows.map(toProviderModel);
  }

  get(providerId: string, modelId: string): ProviderModel | null {
    const row = this.driver.get<ModelRow>(
      `SELECT ${MODEL_COLUMNS} FROM models WHERE provider_id = ? AND model_id = ?`,
      [providerId, modelId],
    );
    return row === undefined ? null : toProviderModel(row);
  }

  /** Removes models of a provider not in `keepModelIds` (refresh stale cleanup). */
  deleteStale(providerId: string, keepModelIds: readonly string[]): void {
    if (keepModelIds.length === 0) {
      this.driver.run('DELETE FROM models WHERE provider_id = ?', [providerId]);
      return;
    }
    const placeholders = keepModelIds.map(() => '?').join(', ');
    this.driver.run(
      `DELETE FROM models WHERE provider_id = ? AND model_id NOT IN (${placeholders})`,
      [providerId, ...keepModelIds],
    );
  }

  /** Sets or clears the tool-calling decision, keeping the limit overrides. */
  setToolCalling(providerId: string, modelId: string, enabled: boolean | null): void {
    const row = this.driver.get<{ user_overrides_json: string | null }>(
      'SELECT user_overrides_json FROM models WHERE provider_id = ? AND model_id = ?',
      [providerId, modelId],
    );
    if (row === undefined) {
      return;
    }
    const current = parseOverrides(row.user_overrides_json);
    const { toolCalling: _previous, ...rest } = current;
    void _previous;
    const next: ModelOverrides = enabled === null ? rest : { ...rest, toolCalling: enabled };
    this.setOverrides(providerId, modelId, Object.keys(next).length === 0 ? null : next);
  }

  /** Replaces the person's values for a model, keeping their tool-calling decision. */
  setParameters(providerId: string, modelId: string, values: Omit<ModelOverrides, 'toolCalling'>): void {
    const row = this.driver.get<{ user_overrides_json: string | null }>(
      'SELECT user_overrides_json FROM models WHERE provider_id = ? AND model_id = ?',
      [providerId, modelId],
    );
    if (row === undefined) return;
    const { toolCalling } = parseOverrides(row.user_overrides_json);
    const set = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined)) as ModelOverrides;
    const next: ModelOverrides = typeof toolCalling === 'boolean' ? { ...set, toolCalling } : set;
    this.setOverrides(providerId, modelId, Object.keys(next).length === 0 ? null : next);
  }

  /** Applies user limit overrides without touching provider-reported info. */
  setOverrides(providerId: string, modelId: string, overrides: ModelOverrides | null): void {
    this.driver.run('UPDATE models SET user_overrides_json = ? WHERE provider_id = ? AND model_id = ?', [
      overrides === null ? null : JSON.stringify(overrides),
      providerId,
      modelId,
    ]);
  }
}