/**
 * Ollama's own API (E4/E5): what the OpenAI-compatible one cannot tell or do — the model's
 * maximum context, what is loaded right now, loading and unloading. Only ever called for a local
 * provider, without credentials.
 */
import { DomainError, type LoadedModel, type ModelRuntimeDetails } from '@cas/protocol';
import { nodeFetch, type ProviderFetch } from './http';
import { transportError } from './errors';

export interface OllamaClient {
  /** True when the server behind this base URL is Ollama. Never throws. */
  detect(signal: AbortSignal): Promise<boolean>;
  describe(model: string, signal: AbortSignal): Promise<ModelRuntimeDetails>;
  running(signal: AbortSignal): Promise<LoadedModel[]>;
  load(model: string, keepAliveSeconds: number | undefined, signal: AbortSignal): Promise<void>;
  unload(model: string, signal: AbortSignal): Promise<void>;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
const label = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value.slice(0, 40) : null);

export function createOllamaClient(baseUrl: string, fetchImpl: ProviderFetch = nodeFetch): OllamaClient {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');

  async function call(path: string, body: unknown, signal: AbortSignal): Promise<Record<string, unknown>> {
    let response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new DomainError('TIMEOUT', 'Ollama did not answer in time', { retryable: true });
      throw transportError(error);
    }
    if (!response.ok) {
      throw new DomainError('PROVIDER_UNAVAILABLE', `Ollama answered ${String(response.status)}`, { retryable: false });
    }
    try {
      return record(await response.json());
    } catch {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Ollama answered something that is not JSON', { retryable: false });
    }
  }

  return {
    async detect(signal) {
      try {
        return typeof (await call('/api/version', undefined, signal))['version'] === 'string';
      } catch {
        return false;
      }
    },
    async describe(model, signal) {
      const shown = await call('/api/show', { model }, signal);
      const info = record(shown['model_info']);
      const contextKey = Object.keys(info).find((key) => key.endsWith('.context_length'));
      const details = record(shown['details']);
      // "parameters" is the Modelfile text; num_ctx there is what the model is loaded with.
      const configured = /^num_ctx\s+(\d+)/m.exec(typeof shown['parameters'] === 'string' ? shown['parameters'] : '')?.[1];
      const capabilities = Array.isArray(shown['capabilities']) ? shown['capabilities'] : [];
      return {
        maxContextWindow: contextKey === undefined ? null : count(info[contextKey]),
        configuredContextWindow: configured === undefined ? null : count(Number(configured)),
        quantization: label(details['quantization_level']),
        parameterSize: label(details['parameter_size']),
        tools: capabilities.includes('tools'),
        vision: capabilities.includes('vision'),
        reasoning: capabilities.includes('thinking'),
      };
    },
    async running(signal) {
      const models = (await call('/api/ps', undefined, signal))['models'];
      if (!Array.isArray(models)) return [];
      return models.flatMap((entry) => {
        const item = record(entry);
        const id = typeof item['name'] === 'string' ? item['name'] : null;
        if (id === null || id === '' || id.length > 200) return [];
        const size = count(item['size']);
        const vram = typeof item['size_vram'] === 'number' && item['size_vram'] >= 0 ? Math.floor(item['size_vram']) : null;
        const expires = typeof item['expires_at'] === 'string' ? Date.parse(item['expires_at']) : Number.NaN;
        return [
          {
            modelId: id,
            sizeBytes: size,
            vramBytes: vram,
            contextLength: count(item['context_length']),
            expiresAt: Number.isNaN(expires) ? null : new Date(expires).toISOString(),
            quantization: label(record(item['details'])['quantization_level']),
          },
        ];
      });
    },
    async load(model, keepAliveSeconds, signal) {
      await call('/api/generate', { model, stream: false, ...(keepAliveSeconds === undefined ? {} : { keep_alive: keepAliveSeconds }) }, signal);
    },
    async unload(model, signal) {
      await call('/api/generate', { model, stream: false, keep_alive: 0 }, signal);
    },
  };
}
