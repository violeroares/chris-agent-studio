import { DomainError, isAborted, isAbortError } from '@cas/protocol';
import { chatContent } from './multimodal';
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

interface ChatMessage {
  readonly role: string;
  readonly content: string | readonly Record<string, unknown>[] | null;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly {
    readonly id: string;
    readonly type: 'function';
    readonly function: { readonly name: string; readonly arguments: string };
  }[];
}

/**
 * Fixes audit defect A-01: only roles the ModelMessage type allows
 * (system|user|assistant) reach the wire; the core forwarded `message.role`
 * verbatim, letting internal roles leak into provider requests.
 * Image parts (0.0.8, E5) travel as the multimodal content array: real
 * base64 image content, never a local path.
 */
function toChatMessages(request: ModelRequest): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const message of request.messages) {
    if (message.role === 'tool') {
      for (const part of message.parts) {
        if (part.type === 'tool_result') {
          out.push({ role: 'tool', tool_call_id: part.callId, content: part.text });
        }
      }
      continue;
    }
    const calls = message.parts.flatMap((part) =>
      part.type === 'tool_call'
        ? [{ id: part.id, type: 'function' as const, function: { name: part.name, arguments: part.arguments } }]
        : [],
    );
    const wire = chatContent(message.parts);
    // A message with tool calls and nothing else sends a null content.
    const content = calls.length > 0 && wire === '' ? null : wire;
    out.push({
      role: message.role,
      content,
      ...(calls.length > 0 ? { tool_calls: calls } : {}),
    });
  }
  return out;
}

function toChatTools(request: ModelRequest): Record<string, unknown>[] | undefined {
  if (request.tools === undefined || request.tools.length === 0) {
    return undefined;
  }
  return request.tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
}

/** Accumulates the fragments of streamed tool calls, keyed by their index. */
type ToolCallAccumulator = Map<number, { id: string; name: string; arguments: string }>;

function absorbToolCallDeltas(acc: ToolCallAccumulator, deltas: unknown): void {
  if (!Array.isArray(deltas)) {
    return;
  }
  for (const raw of deltas) {
    if (raw === null || typeof raw !== 'object') {
      continue;
    }
    const delta = raw as { index?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } };
    const index = typeof delta.index === 'number' ? delta.index : 0;
    const entry = acc.get(index) ?? { id: '', name: '', arguments: '' };
    if (typeof delta.id === 'string' && delta.id !== '') entry.id = delta.id;
    if (typeof delta.function?.name === 'string') entry.name += delta.function.name;
    if (typeof delta.function?.arguments === 'string') entry.arguments += delta.function.arguments;
    acc.set(index, entry);
  }
}

function* flushToolCalls(acc: ToolCallAccumulator, reason?: StopReason): Generator<ModelEvent> {
  for (const [index, entry] of [...acc.entries()].sort((a, b) => a[0] - b[0])) {
    if (entry.name === '') {
      // Do not mask an explicit terminal reason with a retryable parse failure.
      if (reason === 'content_filter' || reason === 'max_tokens' || reason === 'other') continue;
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Malformed tool call in the response');
    }
    yield {
      type: 'tool_call',
      id: entry.id !== '' ? entry.id : `call_${index}`,
      name: entry.name,
      arguments: entry.arguments,
    };
  }
  acc.clear();
}

function mapFinishReason(reason: string): StopReason {
  if (reason === 'stop') return 'end_turn';
  if (reason === 'length') return 'max_tokens';
  if (reason === 'content_filter') return 'content_filter';
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_use';
  return 'other';
}

function cancelled(message: string): DomainError {
  return new DomainError('CANCELLED', message, { retryable: false });
}

/**
 * OpenAI-compatible Chat Completions provider, reimplemented for R1 (audit
 * §6: "reimplementar, no copiar"). Differences from the core adapter:
 * streaming SSE instead of a single JSON call, typed DomainError instead of
 * InferenceError/CancellationError (R1-D1), cooperative cancellation honored
 * during stream iteration, and model discovery via GET /models.
 */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: ProviderFetch;
  private readonly extraHeaders: Readonly<Record<string, string>>;
  private readonly maxOutputChars: number;
  private readonly timeouts: TransportTimeouts;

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

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    if (isAborted(signal)) {
      throw cancelled('Run cancelled before start');
    }
    const chatTools = toChatTools(request);
    const body = JSON.stringify({
      model: request.model,
      messages: toChatMessages(request),
      ...(chatTools !== undefined ? { tools: chatTools } : {}),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.maxOutputTokens !== undefined ? { max_tokens: request.maxOutputTokens } : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.topP !== undefined ? { top_p: request.topP } : {}),
      // Set only for a model whose engine said it takes it; `none` is its spelling of off.
      ...(request.reasoning?.effort === undefined ? {} : { reasoning_effort: request.reasoning.effort === 'off' ? 'none' : request.reasoning.effort }),
    });
    // R1-UX.1 audit P2: connect/first-byte/inactivity deadlines bound a server
    // that leaves the connection open; the watchdog aborts the transport and
    // the stream releases the reader on every exit path (no busy thread).
    const watchdog = createStreamWatchdog(signal, this.timeouts);
    let generatedChars = 0;
    let stopSeen = false;
    let toolCallsSeen = false;
    const toolCalls: ToolCallAccumulator = new Map();
    try {
      const response = await this.send(
        '/chat/completions',
        { method: 'POST', body, signal, accept: 'text/event-stream' },
        watchdog,
      );
      if (!response.ok) {
        const detail = await safeText(response);
        throw httpStatusError(
          response.status,
          detail,
          parseRetryAfterMs(response.headers?.['retry-after']),
          this.location === 'local',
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
      let done = false;
      for await (const message of parseSse(response.body, watchdog.signal)) {
        if (isAborted(signal)) {
          throw cancelled('Run cancelled during stream');
        }
        if (message.data === '[DONE]') {
          done = true;
          break;
        }
        // Some compatible servers emit usage after finish_reason, so the stop
        // event is not necessarily the last one; keep consuming until [DONE].
        for (const event of decodeChunk(message, toolCalls, this.location === 'local')) {
          if (event.type === 'tool_call') {
            toolCallsSeen = true;
          }
          if (event.type === 'stop') {
            if (!stopSeen) {
              watchdog.armTerminal();
            }
            stopSeen = true;
          }
          if (event.type === 'text_delta' || event.type === 'reasoning_delta') {
            generatedChars += event.text.length;
            if (generatedChars > this.maxOutputChars) {
              throw new DomainError('PROVIDER_UNAVAILABLE', 'Generated output exceeds the size limit', { retryable: false });
            }
            if (!stopSeen) {
              watchdog.armIdle();
            }
          }
          yield event;
        }
      }
      if (!stopSeen && toolCalls.size > 0 && done) {
        // Servers that close with [DONE] and no finish_reason after tool calls.
        for (const event of flushToolCalls(toolCalls)) {
          toolCallsSeen = true;
          yield event;
        }
      }
      if (!stopSeen && (!done || (generatedChars === 0 && !toolCallsSeen)) && !isAborted(signal)) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Stream ended before completion');
      }
      // Servers that signal completion only with [DONE] (no finish_reason) must
      // still terminate the event sequence with a stop event (contract).
      if (!stopSeen && done && !isAborted(signal)) {
        yield { type: 'stop', reason: toolCallsSeen ? 'tool_use' : 'end_turn' };
      }
    } catch (error) {
      // A fired deadline is a TIMEOUT (the run fails, never succeeds); the
      // caller's cancellation always wins.
      if (stopSeen && watchdog.terminalGraceElapsed && !isAborted(signal)) {
        return;
      }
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
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Invalid completion response');
    }
    const payload = parsed as {
      choices?: readonly { message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }[];
      error?: unknown;
    };
    if (payload.error !== undefined && payload.error !== null) {
      const error = typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {};
      const said = error['message'];
      throw mapProtocolError(error['code'], error['type'], 'response', this.location === 'local' && typeof said === 'string' ? said : '');
    }
    const choice = payload.choices?.[0];
    const content = choice?.message?.content;
    const rawCalls = choice?.message?.tool_calls;
    const hasCalls = Array.isArray(rawCalls) && rawCalls.length > 0;
    const finish = choice?.finish_reason;
    const assumed = hasCalls ? 'tool_use' : 'end_turn';
    const reason = typeof finish === 'string' && finish !== '' ? mapFinishReason(finish) : assumed;
    if (typeof content !== 'string' && !hasCalls && (reason === 'end_turn' || reason === 'tool_use')) {
      throw new DomainError('INTERNAL', 'Response without usable message content');
    }
    if (typeof content === 'string' && content !== '') {
      yield { type: 'text_delta', text: content };
    }
    if (hasCalls) {
      const acc: ToolCallAccumulator = new Map();
      absorbToolCallDeltas(
        acc,
        (rawCalls as unknown[]).map((call, index) => ({ index, ...(call as object) })),
      );
      yield* flushToolCalls(acc, reason);
    }
    const usage = (parsed as { usage?: Record<string, unknown> }).usage;
    const usageEvent = toUsageEvent(usage);
    if (usageEvent !== null) {
      yield usageEvent;
    }
    // Read as in a stream. A complete body that does not give a reason is taken as finished.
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

interface StreamDelta {
  readonly content?: unknown;
  readonly reasoning_content?: unknown;
  readonly reasoning?: unknown;
  readonly finish_reason?: unknown;
  readonly tool_calls?: unknown;
}

function* decodeChunk(message: SseMessage, toolCalls: ToolCallAccumulator, local: boolean): Generator<ModelEvent> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.data);
  } catch {
    throw new DomainError('INTERNAL', 'Malformed server-sent event payload');
  }
  // R1-UX.1 audit P2: a compatible SSE error object (no `choices`/`usage`)
  // used to be ignored; with a trailing [DONE] the stream could end in an
  // empty success. Classify by protocol code/type only — the remote message
  // text is never published (audit P1).
  const errorField = (parsed as { error?: unknown }).error;
  if (errorField !== undefined && errorField !== null) {
    const errorRecord =
      typeof errorField === 'object' ? (errorField as Record<string, unknown>) : undefined;
    const said = typeof errorField === 'string' ? errorField : errorRecord?.['message'];
    throw mapProtocolError(errorRecord?.['code'], errorRecord?.['type'], 'stream', local && typeof said === 'string' ? said : '');
  }
  const delta = (parsed as { choices?: readonly { delta?: StreamDelta; finish_reason?: unknown }[] }).choices?.[0];
  const streamDelta = delta?.delta;
  if (streamDelta !== undefined) {
    if (typeof streamDelta.content === 'string' && streamDelta.content !== '') {
      yield { type: 'text_delta', text: streamDelta.content };
    }
    const reasoning =
      typeof streamDelta.reasoning_content === 'string'
        ? streamDelta.reasoning_content
        : typeof streamDelta.reasoning === 'string'
          ? streamDelta.reasoning
          : undefined;
    if (reasoning !== undefined && reasoning !== '') {
      yield { type: 'reasoning_delta', text: reasoning };
    }
    absorbToolCallDeltas(toolCalls, streamDelta.tool_calls);
  }
  const finish = delta?.finish_reason;
  if (typeof finish === 'string') {
    const reason = mapFinishReason(finish);
    yield* flushToolCalls(toolCalls, reason);
    yield { type: 'stop', reason };
  }
  const usageEvent = toUsageEvent((parsed as { usage?: unknown }).usage);
  if (usageEvent !== null) {
    yield usageEvent;
  }
}

function toUsageEvent(usage: unknown): ModelEvent | null {
  if (usage === null || typeof usage !== 'object') {
    return null;
  }
  const record = usage as Record<string, unknown>;
  const prompt = record['prompt_tokens'];
  const completion = record['completion_tokens'];
  if (typeof prompt !== 'number' || typeof completion !== 'number') {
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
    inputTokens: prompt,
    outputTokens: completion,
    exact: true,
  };
  const details = record['prompt_tokens_details'];
  if (details !== null && typeof details === 'object') {
    const cached = (details as Record<string, unknown>)['cached_tokens'];
    if (typeof cached === 'number') {
      event.cachedInputTokens = cached;
    }
  }
  const spent = record['completion_tokens_details'];
  if (spent !== null && typeof spent === 'object') {
    const reasoning = (spent as Record<string, unknown>)['reasoning_tokens'];
    if (typeof reasoning === 'number') {
      event.reasoningOutputTokens = reasoning;
    }
  }
  return event;
}