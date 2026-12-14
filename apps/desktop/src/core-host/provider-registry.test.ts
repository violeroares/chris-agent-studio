import { describe, expect, it } from 'vitest';
import {
  createSqlDriver,
  CredentialRepository,
  migrate,
  ModelRepository,
  ProviderRepository,
  SecretRepository,
  type ProviderCreateInput,
  type SqlDriver,
} from '@cas/persistence';
import type { SecretResolverPort } from '@cas/core';
import { DomainError, type ModelInfo, type ModelProvider, type ProviderDTO } from '@cas/protocol';
import { AnthropicProvider, OpenAICompatibleProvider, OpenAIProvider } from '@cas/providers';
import { FakeProvider, type FakeProviderOptions } from '@cas/testing';
import { createProviderRegistry, keepReasoningSettings, type ProviderFactoryOptions } from './provider-registry';

interface Ctx {
  driver: SqlDriver;
  providers: ProviderRepository;
  models: ModelRepository;
  credentials: CredentialRepository;
  secrets: SecretRepository;
}

async function setup(): Promise<Ctx> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  return {
    driver,
    providers: new ProviderRepository(driver),
    models: new ModelRepository(driver),
    credentials: new CredentialRepository(driver),
    secrets: new SecretRepository(driver),
  };
}

function modelInfo(id: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    displayName: id.toUpperCase(),
    contextWindow: 32_000,
    maxOutputTokens: 4_096,
    capabilities: ['streaming'],
    source: 'provider_api',
    ...overrides,
  };
}

function localProvider(env: Ctx, overrides: Partial<ProviderCreateInput> = {}): ProviderDTO {
  return env.providers.create({
    kind: 'openai-compatible',
    name: 'Basalt',
    location: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    ...overrides,
  });
}

function trackingFactory(providerOptions: FakeProviderOptions = {}): {
  factory: (options: ProviderFactoryOptions) => ModelProvider;
  fake: FakeProvider;
  calls: ProviderFactoryOptions[];
} {
  const fake = new FakeProvider(providerOptions);
  const calls: ProviderFactoryOptions[] = [];
  return {
    fake,
    calls,
    factory(options: ProviderFactoryOptions): ModelProvider {
      calls.push(options);
      return fake;
    },
  };
}

function fakeResolver(keys: Record<string, string> = {}): SecretResolverPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async resolveSecret(credentialId: string): Promise<string> {
      calls.push(credentialId);
      const key = keys[credentialId];
      if (key === undefined) {
        throw new DomainError('INTERNAL', `no secret stored for "${credentialId}"`);
      }
      return key;
    },
  };
}

describe('provider registry', () => {
  it('resolves an enabled provider without a credential', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      const tracking = trackingFactory();
      const resolver = fakeResolver();
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: resolver,
        providerFactory: tracking.factory,
      });
      const resolved = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(resolved.providerId).toBe(provider.id);
      expect(resolved.kind).toBe('openai-compatible');
      expect(resolved.location).toBe('local');
      expect(resolved.settings).toBeNull();
      expect(resolved.modelInfo).toBeNull();
      expect(tracking.calls).toHaveLength(1);
      const options = tracking.calls[0];
      expect(options?.providerId).toBe(provider.id);
      expect(options?.kind).toBe('openai-compatible');
      expect(options?.location).toBe('local');
      expect(options?.baseUrl).toBe('http://127.0.0.1:8080/v1');
      expect(options !== undefined && 'apiKey' in options).toBe(false);
      expect(resolver.calls).toEqual([]);
    } finally {
      env.driver.close();
    }
  });

  it('maps persisted settings to provider defaults', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env, {
        settings: { maxOutputTokens: 32_000, temperature: 0.7, reasoningBudgetTokens: 4_096 },
      });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: trackingFactory().factory,
      });
      const resolved = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(resolved.settings).toEqual({
        maxOutputTokens: 32_000,
        temperature: 0.7,
        reasoningBudgetTokens: 4_096,
      });
    } finally {
      env.driver.close();
    }
  });

  it('decrypts the credential through the resolver and caches it', async () => {
    const env = await setup();
    try {
      const credential = env.credentials.create({
        kind: 'api_key',
        providerKind: 'openai-compatible',
        label: 'Basalt',
        hint: 'abcd',
        secretRef: 'sec_test_0001',
      });
      env.secrets.put('sec_test_0001', 'cipher-blob');
      const provider = localProvider(env, { credentialId: credential.id });
      const tracking = trackingFactory();
      const resolver = fakeResolver({ [credential.id]: 'sk-secret-key' });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: resolver,
        providerFactory: tracking.factory,
      });
      const first = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(tracking.calls[0]?.apiKey).toBe('sk-secret-key');
      expect(resolver.calls).toEqual([credential.id]);
      await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(tracking.calls).toHaveLength(1);
      expect(resolver.calls).toHaveLength(1);
      expect(first.provider).toBe(tracking.fake);
    } finally {
      env.driver.close();
    }
  });

  it('refuses an authenticated binding on a plaintext non-loopback endpoint (R1-UX.1 P1)', async () => {
    const env = await setup();
    try {
      const credential = env.credentials.create({
        kind: 'api_key',
        providerKind: 'openai-compatible',
        hint: 'abcd',
        secretRef: 'sec_test_0001',
      });
      env.secrets.put('sec_test_0001', 'cipher-blob');
      // Direct repository write bypassing the handlers: simulates a legacy or
      // tampered row; the registry guard must still refuse the binding.
      const provider = localProvider(env, {
        credentialId: credential.id,
        baseUrl: 'http://10.0.0.5:8080/v1',
        location: 'remote-server',
      });
      const tracking = trackingFactory();
      const resolver = fakeResolver({ [credential.id]: 'sk-secret-key' });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: resolver,
        providerFactory: tracking.factory,
      });
      await expect(registry.adapter(provider.id)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      await expect(
        registry.resolve({ providerId: provider.id, modelId: 'm1' }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      // The key was never decrypted nor handed to any factory.
      expect(resolver.calls).toHaveLength(0);
      expect(tracking.calls).toHaveLength(0);
    } finally {
      env.driver.close();
    }
  });

  it('prefers user overrides over provider-reported model info', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      env.models.upsert({ providerId: provider.id, model: modelInfo('m1'), overrides: { contextWindow: 196_608 } });
      env.models.upsert({ providerId: provider.id, model: modelInfo('m2', { contextWindow: 8_192 }) });
      const tracking = trackingFactory();
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: tracking.factory,
      });
      const resolved = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(resolved.modelInfo).toMatchObject({
        id: 'm1',
        contextWindow: 196_608,
        maxOutputTokens: 4_096,
        source: 'provider_api',
      });
      // Switching models on the same provider: cached adapter, fresh modelInfo.
      const second = await registry.resolve({ providerId: provider.id, modelId: 'm2' });
      expect(second.modelInfo).toMatchObject({ id: 'm2', contextWindow: 8_192 });
      expect(second.provider).toBe(resolved.provider);
      expect(tracking.calls).toHaveLength(1);
      const unknown = await registry.resolve({ providerId: provider.id, modelId: 'missing' });
      expect(unknown.modelInfo).toBeNull();
    } finally {
      env.driver.close();
    }
  });

  it('rejects an unknown provider with a VALIDATION domain error', async () => {
    const env = await setup();
    try {
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: trackingFactory().factory,
      });
      await expect(registry.resolve({ providerId: 'prv_missing', modelId: 'm1' })).rejects.toMatchObject({
        code: 'VALIDATION',
      });
    } finally {
      env.driver.close();
    }
  });

  it('rejects a disabled provider with an INVALID_REQUEST domain error', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env, { enabled: false });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: trackingFactory().factory,
      });
      await expect(registry.resolve({ providerId: provider.id, modelId: 'm1' })).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
      });
    } finally {
      env.driver.close();
    }
  });

  it('fails honestly for provider kinds not wired yet', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env, { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
      const tracking = trackingFactory();
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: tracking.factory,
      });
      await expect(registry.resolve({ providerId: provider.id, modelId: 'm1' })).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
      });
      await expect(registry.resolve({ providerId: provider.id, modelId: 'm1' })).rejects.toThrow(
        /not implemented yet/,
      );
      expect(tracking.calls).toHaveLength(0);
    } finally {
      env.driver.close();
    }
  });

  it('rebuilds the adapter when the configuration fingerprint changes', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      const tracking = trackingFactory();
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: tracking.factory,
      });
      await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      await registry.resolve({ providerId: provider.id, modelId: 'm2' });
      expect(tracking.calls).toHaveLength(1);
      env.providers.update(provider.id, { baseUrl: 'http://127.0.0.1:8081/v1' });
      await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(tracking.calls).toHaveLength(2);
      expect(tracking.calls[1]?.baseUrl).toBe('http://127.0.0.1:8081/v1');
      env.providers.update(provider.id, { enabled: false });
      await expect(registry.resolve({ providerId: provider.id, modelId: 'm1' })).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
      });
    } finally {
      env.driver.close();
    }
  });

  it('builds the adapter for discovery and health probes', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      const tracking = trackingFactory();
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: tracking.factory,
      });
      const built = await registry.adapter(provider.id);
      expect(built).toBe(tracking.fake);
      expect(tracking.calls).toHaveLength(1);
      await expect(registry.adapter('prv_missing')).rejects.toMatchObject({ code: 'VALIDATION' });
      const disabled = localProvider(env, { enabled: false });
      await expect(registry.adapter(disabled.id)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    } finally {
      env.driver.close();
    }
  });

  it('passes the abort signal through to the adapter health probe', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      let received: AbortSignal | null = null;
      const stub: ModelProvider = {
        id: provider.id,
        kind: 'openai-compatible',
        location: 'local',
        listModels: async () => [],
        stream: async function* () {
          yield { type: 'stop', reason: 'end_turn' };
        },
        healthCheck: async (signal: AbortSignal) => {
          received = signal;
          return { ok: true, latencyMs: 1 };
        },
      };
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: () => stub,
      });
      const controller = new AbortController();
      const health = await registry.healthCheck(provider.id, controller.signal);
      expect(health.ok).toBe(true);
      expect(received).toBe(controller.signal);
    } finally {
      env.driver.close();
    }
  });

  it('delegates healthCheck results from the configured adapter', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      const tracking = trackingFactory({ latencyMs: 0, models: [modelInfo('m1')] });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
        providerFactory: tracking.factory,
      });
      const health = await registry.healthCheck(provider.id, new AbortController().signal);
      expect(health.ok).toBe(true);
      expect(health.modelsFound).toBe(1);
    } finally {
      env.driver.close();
    }
  });

  it('builds a real OpenAICompatibleProvider when no factory is injected', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
      });
      const resolved = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(resolved.provider).toBeInstanceOf(OpenAICompatibleProvider);
      expect(resolved.provider).not.toHaveProperty('stream');
      expect(resolved.provider.kind).toBe('openai-compatible');
      expect(resolved.provider.location).toBe('local');
    } finally {
      env.driver.close();
    }
  });

  it('builds AnthropicProvider and OpenAIProvider per kind when no factory is injected', async () => {
    const env = await setup();
    try {
      const anthropic = localProvider(env, {
        kind: 'anthropic',
        name: 'Claude',
        location: 'cloud',
        baseUrl: 'https://api.anthropic.com/v1',
      });
      const openai = localProvider(env, {
        kind: 'openai',
        name: 'OpenAI',
        location: 'cloud',
        baseUrl: 'https://api.openai.com/v1',
      });
      const registry = createProviderRegistry({
        providers: env.providers,
        models: env.models,
        resolveSecret: fakeResolver(),
      });
      const resolvedAnthropic = await registry.resolve({ providerId: anthropic.id, modelId: 'm1' });
      expect(resolvedAnthropic.provider).toBeInstanceOf(AnthropicProvider);
      expect(resolvedAnthropic.provider).not.toHaveProperty('stream');
      expect(resolvedAnthropic.provider.kind).toBe('anthropic');
      expect(resolvedAnthropic.provider.location).toBe('cloud');
      const resolvedOpenai = await registry.resolve({ providerId: openai.id, modelId: 'm1' });
      expect(resolvedOpenai.provider).toBeInstanceOf(OpenAIProvider);
      expect(resolvedOpenai.provider).not.toHaveProperty('stream');
      expect(resolvedOpenai.provider.kind).toBe('openai');
    } finally {
      env.driver.close();
    }
  });
});
it.each(['resolve', 'adapter'] as const)('rejects %s when a credential is revoked during decryption', async (operation) => {
  const env = await setup();
  try {
    const credential = env.credentials.create({ kind: 'api_key', providerKind: 'openai-compatible', hint: 'abcd', secretRef: 'sec_test_0001' });
    const provider = localProvider(env, { credentialId: credential.id });
    const tracking = trackingFactory();
    let release!: (key: string) => void;
    const decrypted = new Promise<string>((resolve) => { release = resolve; });
    const registry = createProviderRegistry({
      providers: env.providers, models: env.models,
      providerFactory: tracking.factory,
      resolveSecret: { resolveSecret: () => decrypted },
    });
    const pending = operation === 'resolve'
      ? registry.resolve({ providerId: provider.id, modelId: 'm1' })
      : registry.adapter(provider.id);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    env.providers.update(provider.id, { credentialId: null });
    release('CAS_FAKE_REVOKED_KEY');
    await rejected;
    expect(tracking.calls).toEqual([]);
  } finally {
    env.driver.close();
  }
});

describe('reasoning capabilities (MOD-01)', () => {
  it('describes each kind only by what its API admits', async () => {
    const env = await setup();
    try {
      const anthropic = env.providers.create({ kind: 'anthropic', name: 'A', location: 'cloud', baseUrl: 'https://api.anthropic.com' });
      const openai = env.providers.create({ kind: 'openai', name: 'O', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      env.models.upsert({ providerId: anthropic.id, model: modelInfo('m1', { capabilities: ['streaming', 'reasoning'] }) });
      env.models.upsert({ providerId: openai.id, model: modelInfo('m1', { capabilities: ['streaming', 'reasoning'] }) });
      const local = localProvider(env);
      env.models.upsert({ providerId: local.id, model: modelInfo('m1', { capabilities: ['streaming', 'reasoning'] }) });
      const registry = createProviderRegistry({ providers: env.providers, models: env.models, resolveSecret: fakeResolver() });

      const anthropicResolved = await registry.resolve({ providerId: anthropic.id, modelId: 'm1' });
      // Anthropic: thinking with a token budget per request; no effort levels.
      expect(anthropicResolved.reasoning).toEqual({ supported: true, efforts: [], budget: true });

      const openaiResolved = await registry.resolve({ providerId: openai.id, modelId: 'm1' });
      // OpenAI Responses: summary mode only; no token budget.
      expect(openaiResolved.reasoning).toEqual({ supported: true, efforts: [], budget: false });

      const localResolved = await registry.resolve({ providerId: local.id, modelId: 'm1' });
      // OpenAI-compatible/local: no request parameter is claimed.
      expect(localResolved.reasoning).toEqual({ supported: false, efforts: [], budget: false });
    } finally {
      env.driver.close();
    }
  });

  it('claims nothing for a model without the reasoning capability', async () => {
    const env = await setup();
    try {
      const provider = localProvider(env);
      env.models.upsert({ providerId: provider.id, model: modelInfo('m1') });
      const registry = createProviderRegistry({ providers: env.providers, models: env.models, resolveSecret: fakeResolver() });
      const resolved = await registry.resolve({ providerId: provider.id, modelId: 'm1' });
      expect(resolved.reasoning).toEqual({ supported: false, efforts: [], budget: false });
    } finally {
      env.driver.close();
    }
  });

  it('keeps a run reasoning setting only within what the provider admits', () => {
    const reasoningModel = {
      ...modelInfo('m1', { capabilities: ['reasoning'] }),
      providerId: 'prv_test',
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
      toolCallingOverride: null,
    };
    expect(keepReasoningSettings('anthropic', null, { effort: 'high' })).toBeNull();
    expect(keepReasoningSettings('anthropic', reasoningModel, { effort: 'high' })).toBeNull();
    expect(keepReasoningSettings('anthropic', reasoningModel, { budgetTokens: 512 })).toEqual({ budgetTokens: 512 });
    expect(keepReasoningSettings(null, null, { effort: 'high' })).toBeNull();
    expect(keepReasoningSettings('openai', null, null)).toBeNull();
  });
});
