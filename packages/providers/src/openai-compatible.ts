import {DomainError,isAborted,isAbortError} from '@cas/protocol';
import type {HealthResult,ModelInfo,ProviderKind,ProviderLocation} from '@cas/protocol';
import {classifyHttpStatus,httpStatusError,httpStatusMessage,parseRetryAfterMs,safeText,transportError} from './errors';
import {nodeFetch,type ProviderFetch,type ProviderHttpResponse} from './http';
import {assertCredentialTransport} from './security';
import {MAX_GENERATED_CHARS,resolveTimeouts,type StreamWatchdog,type TransportTimeouts} from './timeouts';


export interface OpenAICompatibleOptions {
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly fetchImpl?: ProviderFetch;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /** Provider instance id used in logs/events; defaults to the kind. */
  readonly id?: string;
  readonly kind?: ProviderKind;
  readonly location?: ProviderLocation;
  /**
   * Transport deadlines for inference calls (R1-UX.1 audit P2); invalid or
   * missing values fall back to the generous defaults (local prefill).
   */
  readonly maxOutputChars?: number;
  readonly timeouts?: Partial<TransportTimeouts>;
}


function cancelled(message: string): DomainError {
  return new DomainError('CANCELLED', message, { retryable: false });
}
/** Product discovery and health only. Inference is owned by Pi. */
export class OpenAICompatibleProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  protected readonly baseUrl: string;
  protected readonly apiKey: string | undefined;
  protected readonly fetchImpl: ProviderFetch;
  protected readonly extraHeaders: Readonly<Record<string, string>>;
  protected readonly maxOutputChars: number;
  protected readonly timeouts: TransportTimeouts;

  constructor(options: OpenAICompatibleOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    // R1-UX.1 audit P1: an API key may never travel over plaintext HTTP to a
    // non-loopback endpoint; fail fast at construction with a typed error.
    assertCredentialTransport(this.baseUrl, this.hasKey);
    this.fetchImpl = options.fetchImpl ?? nodeFetch;
    this.extraHeaders = options.extraHeaders ?? {};
    this.timeouts = resolveTimeouts(options.timeouts);
    this.maxOutputChars = options.maxOutputChars ?? MAX_GENERATED_CHARS;
    this.kind = options.kind ?? 'openai-compatible';
    this.id = options.id ?? this.kind;
    this.location = options.location ?? 'local';
  }

  protected get hasKey(): boolean {
    return this.apiKey !== undefined && this.apiKey.length > 0;
  }

  protected headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...this.extraHeaders,
    };
    if (this.apiKey !== undefined && this.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  protected async send(
    path: string,
    init: { method: string; body?: string; signal?: AbortSignal; accept?: string },
    watchdog?: StreamWatchdog,
  ): Promise<ProviderHttpResponse> {
    const headers = this.headers();
    if (init.accept !== undefined) {
      headers['accept'] = init.accept;
    }
    const transportSignal = watchdog?.signal ?? init.signal;
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method,
        headers,
        ...(init.body !== undefined ? { body: init.body } : {}),
        ...(transportSignal !== undefined ? { signal: transportSignal } : {}),
        // R1-UX.1 audit P1: the authenticated transport blocks redirects so a
        // 3xx response can never carry the credential header to another origin.
        ...(this.hasKey ? { redirect: 'error' as const } : {}),
      });
    } catch (error) {
      // R1-UX.1 audit P2: a fired deadline is a TIMEOUT, never a cancellation;
      // the caller's abort always wins the classification.
      if (watchdog !== undefined && watchdog.timedOut && !isAborted(init.signal)) {
        throw watchdog.timeoutError();
      }
      if (isAbortError(error) || isAborted(init.signal)) {
        throw cancelled('Request cancelled');
      }
      throw transportError(error);
    }
  }

  protected async throwIfFailed(response: ProviderHttpResponse): Promise<void> {
    if (response.ok) {
      return;
    }
    const detail = await safeText(response);
    throw httpStatusError(
      response.status,
      detail,
      parseRetryAfterMs(response.headers?.['retry-after']),
      this.location === 'local',
    );
  }

  async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    if (isAborted(signal)) {
      throw cancelled('Model listing cancelled before start');
    }
    const response = await this.send('/models', { method: 'GET', signal });
    await this.throwIfFailed(response);
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (error) {
      // A typed failure (e.g. the bounded-body cap) passes through verbatim.
      if (error instanceof DomainError) {
        throw error;
      }
      throw new DomainError('INTERNAL', 'Model listing response is not valid JSON');
    }
    const data = typeof parsed === 'object' && parsed !== null ? (parsed as { data?: unknown }).data : undefined;
    if (!Array.isArray(data)) {
      throw new DomainError('INTERNAL', 'Model listing response has no data array');
    }
    const models: ModelInfo[] = [];
    for (const entry of data as unknown[]) {
      if (typeof entry !== 'object' || entry === null) continue;
      const model = entry as {
        id?: unknown;
        meta?: { n_ctx?: unknown } | null;
        architecture?: { input_modalities?: unknown } | null;
      };
      const id = model.id;
      if (typeof id !== 'string' || id.length === 0 || id.length > 200) continue;
      const context = model.meta?.n_ctx;
      const modalities = model.architecture?.input_modalities;
      const acceptsImages = Array.isArray(modalities) &&
        modalities.every((value: unknown) => typeof value === 'string') &&
        modalities.includes('image');
      models.push({
        id,
        displayName: id,
        contextWindow: typeof context === 'number' && Number.isSafeInteger(context) && context > 0 ? context : null,
        maxOutputTokens: null,
        capabilities: acceptsImages ? ['streaming', 'vision'] : ['streaming'],
        source: 'provider_api',
      });
    }
    return models;
  }

  async healthCheck(signal: AbortSignal): Promise<HealthResult> {
    const startedAt = Date.now();
    if (isAborted(signal)) {
      throw cancelled('Health check cancelled before start');
    }
    try {
      const response = await this.send('/models', { method: 'GET', signal });
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        // R1-UX.1 audit P1: remote bodies are never published by the probe;
        // the detail is a CAS-generated, classification-derived message.
        const detail = await safeText(response);
        const kind = classifyHttpStatus(response.status, detail);
        return { ok: false, latencyMs, detail: httpStatusMessage(response.status, kind) };
      }
      const parsed = (await response.json()) as { data?: unknown };
      const count = Array.isArray(parsed.data) ? parsed.data.length : 0;
      return { ok: true, latencyMs, modelsFound: count };
    } catch (error) {
      if (error instanceof DomainError && error.code === 'CANCELLED') {
        throw error;
      }
      // transportError messages are sanitized and bounded (<= 200 chars).
      const domain = transportError(error);
      return { ok: false, latencyMs: Date.now() - startedAt, detail: domain.message };
    }
  }
}
