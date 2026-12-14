import type {
  LoggerPort,
  ModelReasoningCapabilitiesDTO,
  ProviderDefaults,
  ProviderRegistryPort,
  ResolvedProvider,
  SecretResolverPort,
} from '@cas/core';
import type { ReasoningSettings } from '@cas/protocol';
import {
  effortLevels,
  CREDENTIAL_TRANSPORT_MESSAGE,
  DomainError,
  isSecureEndpoint,
  type HealthResult,
  type ModelInfo,
  type ModelProvider,
  type ModelRef,
  type ProviderDTO,
  type ProviderKind,
  type ProviderLocation,
  type ProviderModel,
} from '@cas/protocol';
import type { ModelRepository, ProviderRepository, ProviderSettings } from '@cas/persistence';
import { AnthropicProvider, OpenAICompatibleProvider, OpenAIProvider, nodeFetch, providerTimeouts } from '@cas/providers';
import { withRetryAfterSeconds } from './retry-after-fetch';

/**
 * Provider registry (Core Host): resolves a ModelRef into a live
 * ModelProvider for the conversation runtime (ProviderRegistryPort), and
 * powers the Settings connectivity probe. Configuration comes from SQLite
 * (ProviderRepository/ModelRepository); the API key is decrypted in main
 * through the SecretResolverPort (R1-D7) and only ever handed to the adapter
 * constructor — never logged, never returned across IPC.
 *
 * Resolved providers are cached per providerId with a configuration
 * fingerprint (updatedAt + kind + location + baseUrl + credentialId +
 * enabled + settings), so a config change rebuilds the adapter and a new
 * credential triggers a fresh decryption.
 */

export interface ProviderFactoryOptions {
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly responseTimeoutSeconds?: number | undefined;
}

/**
 * Test seam (R1-D14): apps/desktop injects FakeProvider-backed factories in
 * integration tests. Production uses OpenAICompatibleProvider + nodeFetch.
 */
type CatalogProvider=Omit<ModelProvider,'stream'>;
export type ProviderFactory = (options: ProviderFactoryOptions) => CatalogProvider;

export interface ProviderRegistryDeps {
  readonly providers: ProviderRepository;
  readonly models: ModelRepository;
  readonly resolveSecret: SecretResolverPort;
  readonly logger?: LoggerPort;
  readonly providerFactory?: ProviderFactory;
}

export interface ProviderRegistry extends ProviderRegistryPort {
  /** Builds the configured adapter for a provider (discovery, health probe). */
  adapter(providerId: string): Promise<CatalogProvider>;
  invalidate(providerId: string): void;
  /** Connectivity probe for the Settings UI ("Probar conexión"). */
  healthCheck(providerId: string, signal: AbortSignal): Promise<HealthResult>;
}

interface CacheEntry {
  readonly fingerprint: string;
  /** Everything except modelInfo: that depends on the requested ModelRef. */
  readonly resolved: Omit<ResolvedProvider, 'modelInfo'>;
}

/** Kinds wired in this build (block 2b); ollama/llamacpp arrive in a later stage. */
const IMPLEMENTED_KINDS: readonly ProviderKind[] = ['openai-compatible', 'anthropic', 'openai'];

function defaultProviderFactory(options: ProviderFactoryOptions): CatalogProvider {
  const shared = {
    timeouts: providerTimeouts(options.location, options.responseTimeoutSeconds),
    baseUrl: options.baseUrl,
    ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
    id: options.providerId,
    kind: options.kind,
    location: options.location,
    fetchImpl: withRetryAfterSeconds(nodeFetch, () => Date.now()),
  };
  switch (options.kind) {
    case 'anthropic':
      return new AnthropicProvider(shared);
    case 'openai':
      return new OpenAIProvider(shared);
    default:
      return new OpenAICompatibleProvider(shared);
  }
}

function fingerprintOf(provider: ProviderDTO, settings: ProviderSettings | null): string {
  return [
    provider.updatedAt,
    provider.kind,
    provider.location,
    provider.baseUrl,
    provider.credentialId ?? '',
    provider.enabled ? '1' : '0',
    JSON.stringify(settings ?? null),
  ].join('|');
}

function toDefaults(settings: ProviderSettings | null): ProviderDefaults | null {
  if (settings === null) {
    return null;
  }
  return {
    ...(settings.maxOutputTokens !== undefined ? { maxOutputTokens: settings.maxOutputTokens } : {}),
    ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
    ...(settings.reasoningBudgetTokens !== undefined
      ? { reasoningBudgetTokens: settings.reasoningBudgetTokens }
      : {}),
  };
}

/** User overrides take precedence over provider-reported limits (R1-D10). */
function buildModelInfo(stored: ProviderModel | null): ModelInfo | null {
  if (stored === null) {
    return null;
  }
  return {
    id: stored.id,
    displayName: stored.displayName,
    contextWindow: stored.contextWindowOverride ?? stored.contextWindow,
    maxOutputTokens: stored.maxOutputTokensOverride ?? stored.maxOutputTokens,
    capabilities: stored.capabilities,
    source: stored.source,
  };
}

/** A model's own sampling values win over its provider's. */
function withModelParameters(defaults: ProviderDefaults | null | undefined, stored: ProviderModel | null): ProviderDefaults | null {
  const own = {
    ...(stored?.temperatureOverride != null ? { temperature: stored.temperatureOverride } : {}),
    ...(stored?.topPOverride != null ? { topP: stored.topPOverride } : {}),
    ...(stored?.maxOutputTokensOverride != null ? { maxOutputTokens: stored.maxOutputTokensOverride } : {}),
    ...(stored?.reasoningEffortOverride != null ? { reasoningEffort: stored.reasoningEffortOverride } : {}),
  };
  return Object.keys(own).length === 0 ? (defaults ?? null) : { ...(defaults ?? {}), ...own };
}

/**
 * What one model's reasoning can take (MOD-01, CAS 0.0.9). Each kind is
 * described only by what its API really admits:
 * - Anthropic: `thinking` with `budget_tokens` per request; no effort levels.
 * - OpenAI (Responses API): summary mode only; no token budget, no levels.
 * - OpenAI-compatible / local engines: reasoning arrives as content; whether
 *   the endpoint accepts a request parameter cannot be assumed, so nothing is
 *   claimed. `off` is never offered either.
 * - Ollama and llamacpp: not wired in this build; nothing is claimed.
 */
export function modelReasoningCapabilities(kind: ProviderKind, stored: ProviderModel | null | undefined): ModelReasoningCapabilitiesDTO {
  const reported = stored?.capabilities.includes('reasoning') === true;
  switch (kind) {
    case 'anthropic':
      return { supported: reported, efforts: [], budget: reported };
    case 'openai':
      return { supported: reported, efforts: [], budget: false };
    case 'openai-compatible': {
      // Only what the engine itself said at discovery: a compatible endpoint is not assumed to take it.
      const efforts = effortLevels(stored?.capabilities ?? []);
      return { supported: efforts.length > 0, efforts, budget: false };
    }
    default:
      return { supported: false, efforts: [], budget: false };
  }
}

/**
 * The reasoning setting kept for a run (MOD-01): only the part the provider
 * really admits for its model is stored. An empty result means "the provider
 * default", which is stored as nothing.
 */
export function keepReasoningSettings(
  kind: ProviderKind | null | undefined,
  stored: ProviderModel | null | undefined,
  settings: ReasoningSettings | null | undefined,
): ReasoningSettings | null {
  if (settings === null || settings === undefined || kind === null || kind === undefined) return null;
  const caps = modelReasoningCapabilities(kind, stored);
  const effort =
    caps.supported && settings.effort !== undefined && caps.efforts.includes(settings.effort) ? settings.effort : undefined;
  const budget = caps.budget && settings.budgetTokens !== undefined ? settings.budgetTokens : undefined;
  if (effort === undefined && budget === undefined) return null;
  return { ...(effort !== undefined ? { effort } : {}), ...(budget !== undefined ? { budgetTokens: budget } : {}) };
}

export type ToolCallingSupport = 'supported' | 'unsupported' | 'unknown';

/**
 * Whether a model may be offered tools. Not every model supports them, so the
 * answer is explicit: the user's override wins, then the provider-reported
 * capability, then the provider kind (OpenAI and Anthropic APIs define tool
 * calling for their chat models). Everything else is `unknown` and is not
 * offered tools until the user enables it for that model.
 */
export function toolCallingSupport(kind: ProviderKind, stored: ProviderModel | null): ToolCallingSupport {
  if (stored?.toolCallingOverride !== null && stored?.toolCallingOverride !== undefined) {
    return stored.toolCallingOverride ? 'supported' : 'unsupported';
  }
  if (stored?.capabilities.includes('tools') === true) {
    return 'supported';
  }
  return kind === 'openai' || kind === 'anthropic' ? 'supported' : 'unknown';
}

export function createProviderRegistry(deps: ProviderRegistryDeps): ProviderRegistry {
  const cache = new Map<string, CacheEntry>();

  /**
   * R1-UX.1 audit P1 (defense in depth): a linked credential may only be
   * decrypted for an endpoint allowed to carry it (HTTPS anywhere, plaintext
   * HTTP loopback only). Checked BEFORE decryption so a disallowed binding
   * never touches the secret channel, whatever the row history is.
   */
  function assertCredentialBinding(provider: ProviderDTO): void {
    if (provider.credentialId !== null && !isSecureEndpoint(provider.baseUrl)) {
      throw new DomainError('PERMISSION_DENIED', CREDENTIAL_TRANSPORT_MESSAGE, {
        retryable: false,
      });
    }
  }

  function buildProvider(provider: ProviderDTO, apiKey: string | undefined): CatalogProvider {
    if (!IMPLEMENTED_KINDS.includes(provider.kind)) {
      // Honest failure, never a simulated provider: the kind is not wired yet.
      throw new DomainError('INVALID_REQUEST', `provider kind "${provider.kind}" is not implemented yet`);
    }
    // R1-UX.1 audit P1 (defense in depth): never hand a decrypted key to an
    // adapter pointed at a plaintext non-loopback endpoint, whatever factory
    // built it. Production adapters also guard at construction.
    if (apiKey !== undefined && apiKey.length > 0 && !isSecureEndpoint(provider.baseUrl)) {
      throw new DomainError('PERMISSION_DENIED', CREDENTIAL_TRANSPORT_MESSAGE, {
        retryable: false,
      });
    }
    const factory = deps.providerFactory ?? defaultProviderFactory;
    return factory({
      providerId: provider.id,
      kind: provider.kind,
      location: provider.location,
      baseUrl: provider.baseUrl,
      ...(apiKey !== undefined ? { apiKey } : {}),
      responseTimeoutSeconds: provider.settings.responseTimeoutSeconds,
    });
  }

  async function loadApiKey(credentialId: string | null): Promise<string | undefined> {
    if (credentialId === null) {
      return undefined;
    }
    return deps.resolveSecret.resolveSecret(credentialId);
  }

  function ensureCurrent(provider: ProviderDTO): void {
    const current = deps.providers.get(provider.id);
    if (current === null || current.updatedAt !== provider.updatedAt) {
      throw new DomainError('INVALID_REQUEST', 'Provider configuration changed');
    }
  }

  async function resolve(modelRef: ModelRef): Promise<ResolvedProvider> {
    const provider = deps.providers.get(modelRef.providerId);
    if (provider === null) {
      throw new DomainError('VALIDATION', `provider "${modelRef.providerId}" not found`);
    }
    if (!provider.enabled) {
      throw new DomainError('INVALID_REQUEST', `provider "${provider.id}" is disabled`);
    }
    assertCredentialBinding(provider);
    const settings = deps.providers.getSettings(provider.id);
    const fingerprint = fingerprintOf(provider, settings);
    let cached = cache.get(provider.id);
    if (cached === undefined || cached.fingerprint !== fingerprint) {
      const apiKey = await loadApiKey(provider.credentialId);
      ensureCurrent(provider);
      cached = {
        fingerprint,
        resolved: {
          assertCurrent: () => ensureCurrent(provider),
          providerId: provider.id,
          kind: provider.kind,
          location: provider.location,
          provider: buildProvider(provider, apiKey),
          settings: toDefaults(settings),
        },
      };
      cache.set(provider.id, cached);
    }
    const stored = deps.models.get(provider.id, modelRef.modelId);
    const resolved: ResolvedProvider = {
      ...cached.resolved,
      modelInfo: buildModelInfo(stored),
      settings: withModelParameters(cached.resolved.settings, stored),
      supportsTools: toolCallingSupport(provider.kind, stored) === 'supported',
      reasoning: modelReasoningCapabilities(provider.kind, stored),
    };
    deps.logger?.log('debug', 'provider resolved', { providerId: provider.id, modelId: modelRef.modelId });
    return resolved;
  }

  async function adapter(providerId: string): Promise<CatalogProvider> {
    const provider = deps.providers.get(providerId);
    if (provider === null) {
      throw new DomainError('VALIDATION', `provider "${providerId}" not found`);
    }
    if (!provider.enabled) {
      throw new DomainError('INVALID_REQUEST', `provider "${provider.id}" is disabled`);
    }
    assertCredentialBinding(provider);
    const apiKey = await loadApiKey(provider.credentialId);
    ensureCurrent(provider);
    return buildProvider(provider, apiKey);
  }

  async function healthCheck(providerId: string, signal: AbortSignal): Promise<HealthResult> {
    const provider = deps.providers.get(providerId);
    const built = await adapter(providerId);
    if (provider !== null) {
      ensureCurrent(provider);
    }
    return built.healthCheck(signal);
  }

  return { resolve, adapter, healthCheck, invalidate: (providerId) => { cache.delete(providerId); } };
}