import { describe, expect, it } from 'vitest';
import type { ProviderDTO, ProviderModel } from '@cas/protocol';
import {
  buildModelConfig,
  buildProviderConfig,
  refreshCasProvider,
  registerCasProviders,
  type ProviderWithModels,
} from './provider-bridge';
import type { ModelRuntimeLike, PiProviderConfigData } from './types';

function makeProvider(overrides: Partial<ProviderDTO> = {}): ProviderDTO {
  return {
    id: 'prov_1',
    kind: 'openai-compatible',
    name: 'Basalt',
    location: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    credentialId: null,
    credentialHint: null,
    settings: {},
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeModel(overrides: Partial<ProviderModel> = {}): ProviderModel {
  return {
    providerId: 'prov_1',
    id: 'Qwen4-35B-A3B',
    displayName: 'Qwen4 35B A3B',
    contextWindow: 262_144,
    maxOutputTokens: 32_768,
    capabilities: ['tools', 'reasoning'],
    source: 'catalog',
    contextWindowOverride: null,
    maxOutputTokensOverride: null,
    toolCallingOverride: null,
    ...overrides,
  } as ProviderModel;
}

function makeRuntime(): ModelRuntimeLike & {
  readonly registered: Map<string, PiProviderConfigData>;
  readonly unregistered: string[];
} {
  const registered = new Map<string, PiProviderConfigData>();
  const unregistered: string[] = [];
  return {
    registered,
    unregistered,
    registerProvider(id, config) {
      registered.set(id, config);
    },
    unregisterProvider(id) {
      unregistered.push(id);
      registered.delete(id);
    },
    getModel() {
      return undefined;
    },
    getModels() {
      return [];
    },
  };
}

describe('buildModelConfig', () => {
  it('maps capabilities to reasoning and input modalities', () => {
    const config = buildModelConfig({
      id: 'm',
      displayName: 'M',
      capabilities: ['vision', 'reasoning_effort'],
      contextWindow: 1000,
      maxOutputTokens: 200,
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
    });
    expect(config.reasoning).toBe(true);
    expect(config.input).toEqual(['text', 'image']);
  });

  it('is text-only and non-reasoning without those capabilities', () => {
    const config = buildModelConfig({
      id: 'm',
      displayName: 'M',
      capabilities: ['tools'],
      contextWindow: 1000,
      maxOutputTokens: 200,
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
    });
    expect(config.reasoning).toBe(false);
    expect(config.input).toEqual(['text']);
  });

  it('prefers the user override over the provider-reported limit', () => {
    const config = buildModelConfig({
      id: 'm',
      displayName: 'M',
      capabilities: [],
      contextWindow: 1000,
      maxOutputTokens: 200,
      contextWindowOverride: 4096,
      maxOutputTokensOverride: 512,
    });
    expect(config.contextWindow).toBe(4096);
    expect(config.maxTokens).toBe(512);
  });

  it('falls back to conservative defaults when the model declares nothing', () => {
    const config = buildModelConfig({
      id: 'm',
      displayName: 'M',
      capabilities: [],
      contextWindow: null,
      maxOutputTokens: null,
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
    });
    expect(config.contextWindow).toBe(128_000);
    expect(config.maxTokens).toBe(16_384);
  });

  it('reports honest zero cost', () => {
    const config = buildModelConfig({
      id: 'm',
      displayName: 'M',
      capabilities: [],
      contextWindow: 1,
      maxOutputTokens: 1,
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
    });
    expect(config.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('buildProviderConfig', () => {
  it('maps an enabled openai-compatible provider', () => {
    const entry: ProviderWithModels = { provider: makeProvider(), models: [makeModel()] };
    const config = buildProviderConfig(entry);
    expect(config).not.toBeNull();
    expect(config?.api).toBe('openai-completions');
    expect(config?.baseUrl).toBe('http://127.0.0.1:8080/v1');
    expect(config?.models).toHaveLength(1);
  });

  it('maps the openai kind to the responses API', () => {
    const entry: ProviderWithModels = {
      provider: makeProvider({ kind: 'openai' }),
      models: [makeModel()],
    };
    expect(buildProviderConfig(entry)?.api).toBe('openai-responses');
  });

  it('maps the anthropic kind to the messages API', () => {
    const entry: ProviderWithModels = {
      provider: makeProvider({ kind: 'anthropic' }),
      models: [makeModel()],
    };
    expect(buildProviderConfig(entry)?.api).toBe('anthropic-messages');
  });

  it('returns null for a disabled provider', () => {
    const entry: ProviderWithModels = {
      provider: makeProvider({ enabled: false }),
      models: [makeModel()],
    };
    expect(buildProviderConfig(entry)).toBeNull();
  });

  it('returns null for a kind not wired for inference (ollama)', () => {
    const entry: ProviderWithModels = {
      provider: makeProvider({ kind: 'ollama' }),
      models: [makeModel()],
    };
    expect(buildProviderConfig(entry)).toBeNull();
  });

  it('returns null when the provider has no models', () => {
    const entry: ProviderWithModels = { provider: makeProvider(), models: [] };
    expect(buildProviderConfig(entry)).toBeNull();
  });

  it('carries authHeader only when requested', () => {
    const entry: ProviderWithModels = { provider: makeProvider(), models: [makeModel()] };
    expect(buildProviderConfig(entry)).not.toHaveProperty('authHeader');
    expect(buildProviderConfig(entry, { authHeader: true })?.authHeader).toBe(true);
  });
});

describe('registerCasProviders', () => {
  it('registers only wired, enabled providers with models', () => {
    const runtime = makeRuntime();
    const entries: ProviderWithModels[] = [
      { provider: makeProvider({ id: 'ok' }), models: [makeModel({ providerId: 'ok' })] },
      { provider: makeProvider({ id: 'off', enabled: false }), models: [makeModel({ providerId: 'off' })] },
      { provider: makeProvider({ id: 'ollama', kind: 'ollama' }), models: [makeModel({ providerId: 'ollama' })] },
      { provider: makeProvider({ id: 'empty' }), models: [] },
    ];
    const registered = registerCasProviders(runtime, entries);
    expect(registered).toEqual(['ok']);
    expect([...runtime.registered.keys()]).toEqual(['ok']);
  });

  it('registers under the CAS provider id so a ModelRef resolves directly', () => {
    const runtime = makeRuntime();
    registerCasProviders(runtime, [
      { provider: makeProvider({ id: 'basalt' }), models: [makeModel({ providerId: 'basalt' })] },
    ]);
    expect(runtime.registered.has('basalt')).toBe(true);
  });
});

describe('refreshCasProvider', () => {
  it('unregisters before re-registering so stale models do not linger', () => {
    const runtime = makeRuntime();
    const entry: ProviderWithModels = { provider: makeProvider(), models: [makeModel()] };
    const ok = refreshCasProvider(runtime, entry);
    expect(ok).toBe(true);
    expect(runtime.unregistered).toEqual(['prov_1']);
    expect(runtime.registered.has('prov_1')).toBe(true);
  });

  it('returns false and leaves nothing registered when the provider is not wired', () => {
    const runtime = makeRuntime();
    const entry: ProviderWithModels = {
      provider: makeProvider({ kind: 'ollama' }),
      models: [makeModel()],
    };
    expect(refreshCasProvider(runtime, entry)).toBe(false);
    expect(runtime.registered.size).toBe(0);
  });
});
