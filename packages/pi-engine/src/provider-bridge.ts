import type { ProviderDTO, ProviderModel } from '@cas/protocol';
import { mapKindToApi, type ModelRuntimeLike, type PiModelConfigData, type PiProviderConfigData } from './types';

/**
 * Provider bridge (ADR-111 §6): CAS provider/model configuration in SQLite is
 * mapped onto Pi's provider registry. The mapping is pure (unit-testable); the
 * application step only calls the injected `ModelRuntimeLike`.
 *
 * The API key is never placed in the config: it is resolved on demand by the
 * CAS-backed `CredentialStore` (see credential-bridge), so Pi never writes a
 * secret to disk (SEGURIDAD). Providers are registered under their CAS provider
 * id, so a `ModelRef { providerId, modelId }` resolves directly.
 */

/** Conservative defaults matching Pi's own model defaults (models-configuration.md). */
const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_TOKENS = 16_384;

/** A provider and its models, as the Core Host reads them from SQLite. */
export interface ProviderWithModels {
  readonly provider: ProviderDTO;
  readonly models: readonly ProviderModel[];
}

/** What one model contributes to the Pi provider configuration. */
export interface PiModelInput {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: readonly string[];
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly contextWindowOverride: number | null;
  readonly maxOutputTokensOverride: number | null;
}

/** Maps one stored CAS model onto a plain Pi model configuration. */
export function buildModelConfig(model: PiModelInput): PiModelConfigData {
  const capabilities = model.capabilities;
  const reasoning = capabilities.includes('reasoning') || capabilities.includes('reasoning_effort');
  const input: ('text' | 'image')[] = capabilities.includes('vision') ? ['text', 'image'] : ['text'];
  return {
    id: model.id,
    name: model.displayName,
    reasoning,
    input,
    // The user's override wins over the provider-reported limit (R1-D10 parity).
    contextWindow: model.contextWindowOverride ?? model.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    maxTokens: model.maxOutputTokensOverride ?? model.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
    // CAS does not track prices; local engines are free. Honest zeros, never a guess.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

/**
 * Builds the Pi provider configuration for one CAS provider, or `null` when the
 * kind is not wired for inference or the provider is disabled or has no models.
 * `null` is an honest "not registered", never a simulated provider.
 */
export function buildProviderConfig(
  entry: ProviderWithModels,
  options: { readonly authHeader?: boolean } = {},
): PiProviderConfigData | null {
  const { provider, models } = entry;
  if (!provider.enabled) return null;
  const api = mapKindToApi(provider.kind);
  if (api === null) return null;
  if (models.length === 0) return null;
  const config: PiProviderConfigData = {
    name: provider.name,
    baseUrl: provider.baseUrl,
    api,
    models: models.map(buildModelConfig),
  };
  return options.authHeader === undefined ? config : { ...config, authHeader: options.authHeader };
}

/**
 * Registers every wired CAS provider on the runtime. Returns the ids actually
 * registered, so the caller can report what changed. A provider whose kind is
 * not wired, that is disabled, or that has no models is skipped (not an error).
 */
export function registerCasProviders(
  modelRuntime: ModelRuntimeLike,
  entries: readonly ProviderWithModels[],
  options: { readonly authHeader?: boolean } = {},
): readonly string[] {
  const registered: string[] = [];
  for (const entry of entries) {
    const config = buildProviderConfig(entry, options);
    if (config === null) continue;
    modelRuntime.registerProvider(entry.provider.id, config);
    registered.push(entry.provider.id);
  }
  return registered;
}

/**
 * Re-registers one provider after a configuration change, removing any previous
 * registration first so stale models do not linger.
 */
export function refreshCasProvider(
  modelRuntime: ModelRuntimeLike,
  entry: ProviderWithModels,
  options: { readonly authHeader?: boolean } = {},
): boolean {
  modelRuntime.unregisterProvider(entry.provider.id);
  const config = buildProviderConfig(entry, options);
  if (config === null) return false;
  modelRuntime.registerProvider(entry.provider.id, config);
  return true;
}
