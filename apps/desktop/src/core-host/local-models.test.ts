import { describe, expect, it } from 'vitest';
import { StudioEventBus } from '@cas/core';
import type { ModelRef, ProviderDTO, ProviderModel } from '@cas/protocol';
import type { ModelRepository, ProviderRepository } from '@cas/persistence';
import type { ProviderFetch } from '@cas/providers';
import { createLocalModels } from './local-models';

const provider = (extra: Partial<ProviderDTO> = {}): ProviderDTO =>
  ({ id: 'prv_00000000000000000000000001', kind: 'openai-compatible', location: 'local', baseUrl: 'http://127.0.0.1:11434/v1', credentialId: null, enabled: true, settings: {}, ...extra }) as ProviderDTO;

function setup(options: { ollama?: boolean; inUse?: ModelRef[]; provider?: ProviderDTO } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const the = options.provider ?? provider();
  const fetchImpl: ProviderFetch = async (url, init) => {
    calls.push({ url, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const answer = url.endsWith('/api/version')
      ? { version: '0.9.0' }
      : url.endsWith('/api/ps')
        ? { models: [{ name: 'qwen4:latest', size: 20_000, size_vram: 12_000, context_length: 32_768, expires_at: '2026-12-13T10:00:00Z', details: { quantization_level: 'Q4_K_M' } }] }
        : url.endsWith('/api/show')
          ? { model_info: { 'qwen4.context_length': 262_144 }, parameters: 'num_ctx 16384', capabilities: ['completion', 'tools', 'thinking'], details: { quantization_level: 'Q4_K_M', parameter_size: '35B' } }
          : {};
    const found = options.ollama !== false;
    return { ok: found, status: found ? 200 : 404, body: null, json: async () => answer, text: async () => '' };
  };
  const local = createLocalModels({
    bus: new StudioEventBus(),
    providers: { get: () => the } as unknown as ProviderRepository,
    models: { get: () => ({ keepAliveSecondsOverride: 600 }) as ProviderModel } as unknown as ModelRepository,
    inUse: () => options.inUse ?? [],
    fetchImpl,
  });
  return { local, calls, the };
}

const listed = [{ id: 'qwen4:latest', displayName: 'qwen4', contextWindow: null, maxOutputTokens: null, capabilities: ['streaming' as const], source: 'provider_api' as const }];

describe('local engine models', () => {
  it('takes the context in effect, not the maximum, and keeps both', async () => {
    const { local, the } = setup();
    const [model] = await local.enrich(the, listed, new AbortController().signal);
    expect(model).toMatchObject({ contextWindow: 32_768, maxContextWindow: 262_144, quantization: 'Q4_K_M', parameterSize: '35B' });
    expect(model!.capabilities).toEqual(expect.arrayContaining(['tools', 'reasoning']));
  });

  it('asks nothing of a remote provider or one with a key', async () => {
    for (const extra of [{ location: 'cloud' as const }, { credentialId: 'crd_00000000000000000000000001' }]) {
      const { local, calls, the } = setup({ provider: provider(extra) });
      expect(await local.enrich(the, listed, new AbortController().signal)).toEqual(listed);
      expect(calls).toHaveLength(0);
    }
  });

  it('leaves another server as it was listed', async () => {
    const { local, the } = setup({ ollama: false });
    expect(await local.enrich(the, listed, new AbortController().signal)).toEqual(listed);
    await expect(Promise.resolve(local.handlers['models.runtime']!({ providerId: the.id }))).resolves.toEqual({ supported: false, loaded: [] });
  });

  it('loads with the chosen keep-alive and refuses to unload a model in use', async () => {
    const { local, calls, the } = setup({ inUse: [{ providerId: provider().id, modelId: 'qwen4:latest' }] });
    await local.handlers['models.load']!({ providerId: the.id, modelId: 'qwen4:latest' });
    expect(calls.find((call) => call.url.endsWith('/api/generate'))!.body).toMatchObject({ keep_alive: 600 });
    const before = calls.length;
    await expect(Promise.resolve(local.handlers['models.unload']!({ providerId: the.id, modelId: 'qwen4:latest' }))).rejects.toMatchObject({ details: { cause: 'model_in_use' } });
    expect(calls.slice(before).some((call) => call.url.endsWith('/api/generate'))).toBe(false);
  });
});

describe('a Basalt engine', () => {
  const ask = async (props: unknown, the = provider()) => {
    const fetchImpl: ProviderFetch = async (url) => {
      const found = url.endsWith('/props');
      return { ok: found, status: found ? 200 : 404, body: null, json: async () => props, text: async () => '' };
    };
    const local = createLocalModels({ bus: new StudioEventBus(), providers: { get: () => the } as unknown as ProviderRepository, models: {} as ModelRepository, inUse: () => [], fetchImpl });
    return (await local.enrich(the, listed, new AbortController().signal))[0]!.capabilities;
  };

  it('takes a reasoning effort only when it says so itself', async () => {
    expect(await ask({ basalt: {}, chat_template_caps: { supports_reasoning_effort: true } })).toContain('reasoning_effort');
    for (const props of [{ chat_template_caps: { supports_reasoning_effort: true } }, { basalt: {}, chat_template_caps: {} }, {}]) {
      expect(await ask(props)).not.toContain('reasoning_effort');
    }
  });
});
