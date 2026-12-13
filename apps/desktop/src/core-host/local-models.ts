/**
 * Local engines (E4/E5): what they can say about their models beyond the compatible API, and
 * loading and unloading them. Today only Ollama answers; another engine would be another client.
 */
import type { StudioEventBus } from '@cas/core';
import {
  DomainError,
  modelsLoadParamsSchema,
  modelsRuntimeParamsSchema,
  modelsSetParametersParamsSchema,
  MODELS_LOAD_METHOD,
  MODELS_RUNTIME_METHOD,
  MODELS_SET_PARAMETERS_METHOD,
  MODELS_UNLOAD_METHOD,
  type ModelInfo,
  type ModelRef,
  type ModelsRuntime,
  type ProviderDTO,
} from '@cas/protocol';
import type { ModelRepository, ProviderRepository } from '@cas/persistence';
import { createOllamaClient, takesReasoningEffort, type OllamaClient, type ProviderFetch } from '@cas/providers';
import type { RequestHandler } from './composition';

/** Asking is quick; loading a large model from disk is not. */
const ASK_TIMEOUT_MS = 10_000;
const LOAD_TIMEOUT_MS = 10 * 60_000;

export interface LocalModelsDeps {
  readonly bus: StudioEventBus;
  readonly providers: ProviderRepository;
  readonly models: ModelRepository;
  readonly inUse: () => readonly ModelRef[];
  readonly fetchImpl?: ProviderFetch;
}

export function createLocalModels(deps: LocalModelsDeps) {
  const client = (provider: ProviderDTO): OllamaClient => createOllamaClient(provider.baseUrl, deps.fetchImpl);

  /** Only a local, compatible provider without a key is ever asked. */
  const ownable = (provider: ProviderDTO): boolean =>
    provider.location === 'local' && provider.kind === 'openai-compatible' && provider.credentialId === null && provider.enabled;

  async function engine(provider: ProviderDTO): Promise<OllamaClient | null> {
    if (!ownable(provider)) return null;
    const ollama = client(provider);
    return (await ollama.detect(AbortSignal.timeout(ASK_TIMEOUT_MS))) ? ollama : null;
  }

  function require(providerId: string): ProviderDTO {
    const provider = deps.providers.get(providerId);
    if (provider === null) throw new DomainError('VALIDATION', `provider "${providerId}" not found`);
    return provider;
  }

  async function runtimeOf(providerId: string): Promise<ModelsRuntime> {
    const ollama = await engine(require(providerId));
    if (ollama === null) return { supported: false, loaded: [] };
    return { supported: true, loaded: await ollama.running(AbortSignal.timeout(ASK_TIMEOUT_MS)) };
  }

  /** Adds what the engine knows. A failure leaves the plain listing: it is never required. */
  async function enrich(provider: ProviderDTO, listed: readonly ModelInfo[], signal: AbortSignal): Promise<ModelInfo[]> {
    const ollama = await engine(provider);
    if (ollama === null) {
      if (!ownable(provider) || !(await takesReasoningEffort(provider.baseUrl, signal, deps.fetchImpl))) return [...listed];
      return listed.map((info) => ({ ...info, capabilities: [...new Set([...info.capabilities, 'reasoning' as const, 'reasoning_effort' as const])] }));
    }
    const running = await ollama.running(signal).catch(() => []);
    const enriched: ModelInfo[] = [];
    for (const info of listed) {
      try {
        const details = await ollama.describe(info.id, signal);
        const capabilities = new Set(info.capabilities);
        if (details.tools) capabilities.add('tools');
        if (details.vision) capabilities.add('vision');
        if (details.reasoning) capabilities.add('reasoning');
        // In effect: what it is loaded with, or what its own file asks for. Never the maximum:
        // Ollama cuts the prompt at the size it loaded, whatever the model could take.
        const effective = running.find((entry) => entry.modelId === info.id)?.contextLength ?? details.configuredContextWindow;
        enriched.push({
          ...info,
          contextWindow: info.contextWindow ?? effective,
          capabilities: [...capabilities],
          maxContextWindow: details.maxContextWindow,
          quantization: details.quantization,
          parameterSize: details.parameterSize,
        });
      } catch {
        enriched.push(info);
      }
    }
    return enriched;
  }

  /** The same model of the same server, whatever provider entry names it. */
  function busy(provider: ProviderDTO, modelId: string): boolean {
    return deps.inUse().some((ref) => ref.modelId === modelId && deps.providers.get(ref.providerId)?.baseUrl === provider.baseUrl);
  }

  const keepAliveOf = (providerId: string, modelId: string): number | undefined =>
    deps.models.get(providerId, modelId)?.keepAliveSecondsOverride ?? undefined;

  async function act(providerId: string, run: (ollama: OllamaClient, provider: ProviderDTO) => Promise<void>): Promise<ModelsRuntime> {
    const provider = require(providerId);
    const ollama = await engine(provider);
    if (ollama === null) throw new DomainError('INVALID_REQUEST', 'this provider cannot load or unload models');
    await run(ollama, provider);
    return runtimeOf(providerId);
  }

  // Requests through the compatible API reset the engine's own expiry: the chosen one is put back.
  const stopKeeping = deps.bus.onAny((event) => {
    if (event.topic !== 'run.completed') return;
    const threadRun = event.payload as { runId: string };
    const ref = answered.get(threadRun.runId);
    answered.delete(threadRun.runId);
    if (ref === undefined) return;
    const seconds = keepAliveOf(ref.providerId, ref.modelId);
    const provider = deps.providers.get(ref.providerId);
    if (seconds === undefined || provider === null || busy(provider, ref.modelId)) return;
    void engine(provider)
      .then((ollama) => ollama?.load(ref.modelId, seconds, AbortSignal.timeout(ASK_TIMEOUT_MS)))
      .catch(() => undefined);
  });
  const answered = new Map<string, ModelRef>();
  const stopNoting = deps.bus.onAny((event) => {
    if (event.topic !== 'run.state') return;
    const state = event.payload as { runId: string; modelRef?: ModelRef };
    if (state.modelRef !== undefined) answered.set(state.runId, state.modelRef);
  });

  const handlers: Record<string, RequestHandler> = {
    [MODELS_RUNTIME_METHOD]: (params) => runtimeOf(modelsRuntimeParamsSchema.parse(params ?? {}).providerId),
    [MODELS_LOAD_METHOD]: (params) => {
      const { providerId, modelId } = modelsLoadParamsSchema.parse(params ?? {});
      return act(providerId, (ollama) => ollama.load(modelId, keepAliveOf(providerId, modelId), AbortSignal.timeout(LOAD_TIMEOUT_MS)));
    },
    [MODELS_UNLOAD_METHOD]: (params) => {
      const { providerId, modelId } = modelsLoadParamsSchema.parse(params ?? {});
      return act(providerId, async (ollama, provider) => {
        if (busy(provider, modelId)) {
          throw new DomainError('INVALID_REQUEST', 'the model is answering right now; stop that run before unloading it', {
            retryable: false,
            details: { cause: 'model_in_use' },
          });
        }
        await ollama.unload(modelId, AbortSignal.timeout(ASK_TIMEOUT_MS));
      });
    },
    [MODELS_SET_PARAMETERS_METHOD]: (params) => {
      const { providerId, modelId, ...values } = modelsSetParametersParamsSchema.parse(params ?? {});
      require(providerId);
      deps.models.setParameters(providerId, modelId, values);
      return { models: deps.models.list(providerId) };
    },
  };

  return {
    handlers,
    enrich,
    dispose: () => {
      stopKeeping();
      stopNoting();
    },
  };
}
