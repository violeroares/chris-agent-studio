import { DomainError, isAborted, isAbortError } from '@cas/protocol';
import { responsesContent } from './multimodal';
import type {
  HealthResult,
  ModelEvent,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  ProviderKind,
  ProviderLocation,
  StopReason,
} from '@cas/protocol';
import {
  classifyHttpStatus,
  httpStatusError,
  httpStatusMessage,
  mapProtocolError,
  parseRetryAfterMs,
  safeText,
  transportError,
} from './errors';
import {
  nodeFetch,
  selectResponseFormat,
  type ProviderFetch,
  type ProviderHttpResponse,
} from './http';
import { assertCredentialTransport } from './security';
import { parseSse, type SseMessage } from './sse';
import {
  createStreamWatchdog,
  MAX_GENERATED_CHARS,
  resolveTimeouts,
  type StreamWatchdog,
  type TransportTimeouts,
} from './timeouts';

export interface OpenAIOptions {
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

type WireInput = Readonly<Record<string, unknown>>;

/**
 * Fixes audit defect A-01: only roles the ModelMessage type allows
 * (system|user|assistant) reach the wire, forwarded verbatim.
 */
function toInput(request: ModelRequest): WireInput[] {
  const input: WireInput[] = [];
  for (const message of request.messages) {
    if (message.role === 'tool') {
      for (const part of message.parts) {
        if (part.type === 'tool_result') {
          input.push({ type: 'function_call_output', call_id: part.callId, output: part.text });
        }
      }
      continue;
    }
    // Image parts (0.0.8, E5) travel as the multimodal input array.
    const content = responsesContent(message.parts);
    if (content !== undefined || message.role !== 'assistant') {
      input.push({ role: message.role, content: content ?? '' });
    }
    for (const part of message.parts) {
      if (part.type === 'tool_call') {
        input.push({ type: 'function_call', call_id: part.id, name: part.name, arguments: part.arguments });
      }
    }
  }
  return input;
}

function toTools(request: ModelRequest): Record<string, unknown>[] | undefined {
  if (request.tools === undefined || request.tools.length === 0) {
    return undefined;
  }
  return request.tools.map((tool) => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
  }));
}

function mapIncompleteReason(reason: unknown): StopReason {
  if (reason === 'max_output_tokens') return 'max_tokens';
  if (reason === 'content_filter') return 'content_filter';
  return 'other';
}

function cancelled(message: string): DomainError {
  return new DomainError('CANCELLED', message, { retryable: false });
}

/**
 * OpenAI Responses API provider. Reimplemented for R1; the SSE event names
 * and payload shapes follow the documented Responses API streaming contract.
 * Reasoning arrives as `reasoning_summary_text.delta`/`reasoning_text.delta`
 * events when reasoning is enabled with a summary (R1: display only).
 */
export class OpenAIProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: ProviderFetch;
  private readonly extraHeaders: Readonly<Record<string, string>>;
  private readonly maxOutputChars: number;
  private readonly timeouts: TransportTimeouts;

  constructor(options: OpenAIOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    // R1-UX.1 audit P1: an API key may never travel over plaintext HTTP to a
    // non-loopback endpoint; fail fast at construction with a typed error.
    assertCredentialTransport(this.baseUrl, this.hasKey);
    this.fetchImpl = options.fetchImpl ?? nodeFetch;
    this.extraHeaders = options.extraHeaders ?? {};
    this.timeouts = resolveTimeouts(options.timeouts);
    this.maxOutputChars = options.maxOutputChars ?? MAX_GENERATED_CHARS;
    this.kind = options.kind ?? 'openai';
    this.id = options.id ?? this.kind;
    this.location = options.location ?? 'cloud';
  }

  private get hasKey(): boolean {
    return this.apiKey !== undefined && this.apiKey.length > 0;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...this.extraHeaders,
    };
    if (this.apiKey !== undefined && this.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async send(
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

  private async throwIfFailed(response: ProviderHttpResponse): Promise<void> {
    if (response.ok) {
      return;
    }
    const detail = await safeText(response);
    throw httpStatusError(
      response.status,
      detail,
      parseRetryAfterMs(response.headers?.['retry-after']),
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
    const data = (parsed as { data?: unknown }).data;
    if (!Array.isArray(data)) {
      throw new DomainError('INTERNAL', 'Model listing response has no data array');
    }
    const models: ModelInfo[] = [];
    for (const entry of data) {
      const id = (entry as { id?: unknown }).id;
      if (typeof id === 'string' && id.length > 0) {
        models.push({
          id,
          displayName: id,
          contextWindow: null,
          maxOutputTokens: null,
          capabilities: ['streaming'],
          source: 'provider_api',
        });
      }
    }
    return models;
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    if (isAborted(signal)) {
      throw cancelled('Run cancelled before start');
    }
    const body: Record<string, unknown> = {
      model: request.model,
      input: toInput(request),
      stream: true,
    };
    const tools = toTools(request);
    if (tools !== undefined) {
      body['tools'] = tools;
    }
    if (request.maxOutputTokens !== undefined) {
      body['max_output_tokens'] = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      body['temperature'] = request.temperature;
    }
    if (request.reasoning?.budgetTokens !== undefined) {
      // The Responses API has no token budget; summary mode is how reasoning
      // text is exposed (R1 decision: documented approximation).
      body['reasoning'] = { summary: 'detailed' };
    }
    // R1-UX.1 audit P2: connect/first-byte/inactivity deadlines bound a server
    // that leaves the connection open; the watchdog aborts the transport and
    // the stream releases the reader on every exit path (no busy thread).
    const watchdog = createStreamWatchdog(signal, this.timeouts);
    let generatedChars = 0;
    try {
      const response = await this.send(
        '/responses',
        {
          method: 'POST',
          body: JSON.stringify(body),
          signal,
          accept: 'text/event-stream',
        },
        watchdog,
      );
      if (!response.ok) {
        const detail = await safeText(response);
        throw httpStatusError(
          response.status,
          detail,
          parseRetryAfterMs(response.headers?.['retry-after']),
        );
      }
      watchdog.armFirstByte();
      // R1-UX.1 audit P2: dispatch by Content-Type — a normal HTTP JSON
      // response has a body and must NOT end up in the SSE parser.
      const format = selectResponseFormat(response);
      if (format === 'unexpected') {
        throw new DomainError(
          'PROVIDER_UNAVAILABLE',
          'response content type is not supported for completions',
          { retryable: false },
        );
      }
      if (format === 'json' || response.body === null) {
        yield* this.emitJsonCompletion(response, signal);
        return;
      }
      let stopSeen = false;
      const state = { malformedCall: false };
      for await (const message of parseSse(response.body, watchdog.signal)) {
        if (isAborted(signal)) {
          throw cancelled('Run cancelled during stream');
        }
        if (message.data === '[DONE]') {
          break;
        }
        for (const event of decodeChunk(message, state)) {
          if (event.type === 'stop') {
            stopSeen = true;
          }
          if (event.type === 'text_delta' || event.type === 'reasoning_delta') {
            generatedChars += event.text.length;
            if (generatedChars > this.maxOutputChars) {
              throw new DomainError('PROVIDER_UNAVAILABLE', 'Generated output exceeds the size limit', { retryable: false });
            }
            watchdog.armIdle();
          }
          yield event;
        }
        if (stopSeen) {
          break;
        }
      }
      if (!stopSeen && !isAborted(signal)) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Stream ended before completion');
      }
    } catch (error) {
      // A fired deadline is a TIMEOUT (the run fails, never succeeds); the
      // caller's cancellation always wins.
      if (watchdog.timedOut && !isAborted(signal)) {
        throw watchdog.timeoutError();
      }
      if (isAbortError(error) || isAborted(signal)) {
        throw cancelled('Run cancelled during stream');
      }
      throw error;
    } finally {
      watchdog.dispose();
    }
  }

  private async *emitJsonCompletion(
    response: ProviderHttpResponse,
    signal: AbortSignal,
  ): AsyncGenerator<ModelEvent> {
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (error) {
      // A typed failure (e.g. the bounded-body cap) passes through verbatim.
      if (error instanceof DomainError) {
        throw error;
      }
      throw new DomainError('INTERNAL', 'Completion response is not valid JSON');
    }
    if (isAborted(signal)) {
      throw cancelled('Run cancelled');
    }
    if (parsed === null || typeof parsed !== 'object') {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Invalid Responses body');
    }
    const record = parsed as {
      output?: readonly { type?: unknown; content?: readonly { type?: unknown; text?: unknown }[] }[];
      usage?: Record<string, unknown>;
      status?: unknown;
      incomplete_details?: { reason?: unknown };
      error?: { code?: unknown; message?: unknown };
    };
    if (record.status === 'failed' || record.error != null) {
      const error = record.error;
      const errorRecord = error !== null && typeof error === 'object' ? (error as Record<string, unknown>) : undefined;
      // R1-UX.1 audit P1: only the protocol code/type drives classification.
      throw mapProtocolError(errorRecord?.['code'], errorRecord?.['type'], 'response');
    }
    if (record.status !== 'completed' && record.status !== 'incomplete') {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Response is not terminal');
    }
    const texts: string[] = [];
    if (Array.isArray(record.output)) {
      for (const item of record.output) {
        if (item.type !== 'message' || !Array.isArray(item.content)) {
          continue;
        }
        for (const part of item.content) {
          if (part.type === 'output_text' && typeof part.text === 'string') {
            texts.push(part.text);
          }
        }
      }
    }
    const text = texts.join('');
    if (text !== '') {
      yield { type: 'text_delta', text };
    }
    const usageEvent = toUsageEvent(record.usage);
    if (usageEvent !== null) {
      yield usageEvent;
    }
    let reason: StopReason = 'end_turn';
    if (record.status === 'incomplete') {
      reason = mapIncompleteReason(record.incomplete_details?.reason);
    }
    yield { type: 'stop', reason };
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

function* decodeChunk(message: SseMessage, state: { malformedCall: boolean }): Generator<ModelEvent> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.data);
  } catch {
    throw new DomainError('INTERNAL', 'Malformed server-sent event payload');
  }
  const record = parsed as Record<string, unknown>;
  // R1-UX.1 audit P2: a raw SSE error object used to fall through silently;
  // with a trailing [DONE] the stream could end in an empty success. Classify
  // by protocol code/type only — the remote message is never published (P1).
  const errorField = record['error'];
  if (errorField !== undefined && errorField !== null) {
    const errorRecord =
      typeof errorField === 'object' ? (errorField as Record<string, unknown>) : undefined;
    throw mapProtocolError(errorRecord?.['code'], errorRecord?.['type'], 'stream');
  }
  const type = record['type'];
  if (typeof type !== 'string') {
    return;
  }
  if (type === 'response.output_text.delta' || type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
    const delta = record['delta'];
    if (typeof delta === 'string' && delta !== '') {
      yield {
        type: type === 'response.output_text.delta' ? 'text_delta' : 'reasoning_delta',
        text: delta,
      };
    }
    return;
  }
  if (type === 'response.output_item.done') {
    const item = record['item'];
    if (item !== null && typeof item === 'object') {
      const call = item as Record<string, unknown>;
      if (call['type'] === 'function_call') {
        const id = call['call_id'];
        const name = call['name'];
        const args = call['arguments'];
        if (typeof id !== 'string' || typeof name !== 'string' || typeof args !== 'string' || id === '' || name === '') {
          // The terminal event may still report filtering or truncation.
          state.malformedCall = true;
          return;
        }
        yield { type: 'tool_call', id, name, arguments: args };
      }
    }
    return;
  }
  if (type === 'response.completed' || type === 'response.incomplete') {
    const rawResponse = record['response'];
    if (rawResponse === null || typeof rawResponse !== 'object') {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Responses terminal event has no response');
    }
    const response = rawResponse as Record<string, unknown>;
    if (response['status'] !== 'completed' && response['status'] !== 'incomplete') {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Responses terminal event has invalid status');
    }
    const usageEvent = toUsageEvent(response['usage']);
    if (usageEvent !== null) {
      yield usageEvent;
    }
    if (response['status'] === 'incomplete') {
      yield { type: 'stop', reason: mapIncompleteReason((response['incomplete_details'] as { reason?: unknown } | undefined)?.['reason']) };
      return;
    }
    if (state.malformedCall) throw new DomainError('PROVIDER_UNAVAILABLE', 'Malformed function call in the response');
    yield { type: 'stop', reason: 'end_turn' };
    return;
  }
  if (type === 'response.failed' || type === 'response.cancelled') {
    const response = record['response'];
    const responseRecord = response !== null && typeof response === 'object' ? (response as Record<string, unknown>) : undefined;
    const error = responseRecord?.['error'];
    const errorRecord = error !== null && typeof error === 'object' ? (error as Record<string, unknown>) : undefined;
    // R1-UX.1 audit P1: only the protocol code/type drives classification.
    throw mapProtocolError(errorRecord?.['code'], errorRecord?.['type'], 'response');
  }
  // response.created/in_progress, item and part lifecycle events, refusals
  // and function-call argument deltas carry no payload: a call is emitted
  // once, complete, on `response.output_item.done`.
}

function toUsageEvent(usage: unknown): ModelEvent | null {
  if (usage === null || typeof usage !== 'object') {
    return null;
  }
  const record = usage as Record<string, unknown>;
  const input = record['input_tokens'];
  const output = record['output_tokens'];
  if (typeof input !== 'number' || typeof output !== 'number') {
    return null;
  }
  const event: {
    type: 'usage';
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
    reasoningOutputTokens?: number;
    exact: boolean;
  } = {
    type: 'usage',
    inputTokens: input,
    outputTokens: output,
    exact: true,
  };
  const details = record['input_tokens_details'];
  if (details !== null && typeof details === 'object') {
    const cached = (details as Record<string, unknown>)['cached_tokens'];
    if (typeof cached === 'number') {
      event.cachedInputTokens = cached;
    }
  }
  const spent = record['output_tokens_details'];
  if (spent !== null && typeof spent === 'object') {
    const reasoning = (spent as Record<string, unknown>)['reasoning_tokens'];
    if (typeof reasoning === 'number') {
      event.reasoningOutputTokens = reasoning;
    }
  }
  return event;
}