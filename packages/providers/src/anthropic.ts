import { DomainError, isAborted, isAbortError, messageText } from '@cas/protocol';
import { anthropicBlocks } from './multimodal';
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

export interface AnthropicOptions {
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly fetchImpl?: ProviderFetch;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /** Provider instance id used in logs/events; defaults to the kind. */
  readonly id?: string;
  readonly kind?: ProviderKind;
  readonly location?: ProviderLocation;
  /** API version sent in `anthropic-version`; defaults to 2023-06-01. */
  readonly apiVersion?: string;
  /**
   * Transport deadlines for inference calls (R1-UX.1 audit P2); invalid or
   * missing values fall back to the generous defaults (local prefill).
   */
  readonly maxOutputChars?: number;
  readonly timeouts?: Partial<TransportTimeouts>;
}

const DEFAULT_API_VERSION = '2023-06-01';
/** Messages API requires max_tokens; conservative default when the runtime does not reserve one. */
const DEFAULT_MAX_TOKENS = 4096;

type WireBlock = Readonly<Record<string, unknown>>;
interface WireMessage {
  readonly role: string;
  readonly content: string | readonly WireBlock[];
}

function parseToolInput(raw: string): unknown {
  try {
    const parsed: unknown = raw.trim() === '' ? {} : JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Fixes audit defect A-01: only roles the ModelMessage type allows
 * (system|user|assistant) reach the wire. The Messages API takes `system`
 * separately, so system messages are collected into the `system` field and
 * the rest are forwarded verbatim.
 */
function toMessages(request: ModelRequest): { system: string | undefined; messages: WireMessage[] } {
  const systemParts: string[] = [];
  const messages: WireMessage[] = [];
  for (const message of request.messages) {
    if (message.role === 'system') {
      systemParts.push(messageText(message));
      continue;
    }
    if (message.role === 'tool') {
      const blocks: WireBlock[] = message.parts.flatMap((part) =>
        part.type === 'tool_result'
          ? [{ type: 'tool_result', tool_use_id: part.callId, content: part.text, is_error: part.isError }]
          : [],
      );
      messages.push({ role: 'user', content: blocks });
      continue;
    }
    const hasImages = message.parts.some((part) => part.type === 'image');
    if (message.parts.some((part) => part.type === 'tool_call') || hasImages) {
      const blocks: WireBlock[] = hasImages ? anthropicBlocks(message.parts) : [];
      if (!hasImages) {
        const text = messageText(message);
        if (text !== '') {
          blocks.push({ type: 'text', text });
        }
      }
      for (const part of message.parts) {
        if (part.type === 'tool_call') {
          blocks.push({ type: 'tool_use', id: part.id, name: part.name, input: parseToolInput(part.arguments) });
        }
      }
      messages.push({ role: message.role, content: blocks });
      continue;
    }
    messages.push({ role: message.role, content: messageText(message) });
  }
  const system = systemParts.join('\n\n');
  return { system: system === '' ? undefined : system, messages };
}

function mapStopReason(reason: string): StopReason {
  if (reason === 'end_turn' || reason === 'stop_sequence') return 'end_turn';
  if (reason === 'max_tokens') return 'max_tokens';
  if (reason === 'refusal') return 'content_filter';
  if (reason === 'tool_use') return 'tool_use';
  return 'other';
}

function cancelled(message: string): DomainError {
  return new DomainError('CANCELLED', message, { retryable: false });
}

const CACHE_CONTROL = { type: 'ephemeral' } as const;

/** Puts a cache breakpoint on the last block of the conversation. */
function markEnd(messages: { role: string; content: unknown }[]): void {
  const last = messages.at(-1);
  if (last === undefined) return;
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...(last.content as object[])];
  const end = blocks.at(-1) as { type?: string; text?: string } | undefined;
  // An empty text block cannot be marked.
  if (end === undefined || (end.type === 'text' && end.text === '')) return;
  blocks[blocks.length - 1] = { ...end, cache_control: CACHE_CONTROL };
  messages[messages.length - 1] = { ...last, content: blocks };
}

interface StreamUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheCreationInputTokens: number | null;
}

/**
 * Anthropic Messages API provider. Reimplemented for R1 (not copied from the
 * experimental core, which only spoke OpenAI-compatible chat). Emits the same
 * ModelEvent contract as the other adapters: text_delta/reasoning_delta/usage/
 * stop, cooperative cancellation, typed DomainError mapping (R1-D1).
 */
export class AnthropicProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: ProviderFetch;
  private readonly extraHeaders: Readonly<Record<string, string>>;
  private readonly apiVersion: string;
  private readonly maxOutputChars: number;
  private readonly timeouts: TransportTimeouts;

  constructor(options: AnthropicOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    // R1-UX.1 audit P1: an API key may never travel over plaintext HTTP to a
    // non-loopback endpoint; fail fast at construction with a typed error.
    // Anthropic uses the custom `x-api-key` header, so this guard is critical.
    assertCredentialTransport(this.baseUrl, this.hasKey);
    this.fetchImpl = options.fetchImpl ?? nodeFetch;
    this.extraHeaders = options.extraHeaders ?? {};
    this.kind = options.kind ?? 'anthropic';
    this.id = options.id ?? this.kind;
    this.location = options.location ?? 'cloud';
    this.apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    this.timeouts = resolveTimeouts(options.timeouts);
    this.maxOutputChars = options.maxOutputChars ?? MAX_GENERATED_CHARS;
  }

  private get hasKey(): boolean {
    return this.apiKey !== undefined && this.apiKey.length > 0;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'anthropic-version': this.apiVersion,
      ...this.extraHeaders,
    };
    if (this.apiKey !== undefined && this.apiKey.length > 0) {
      headers['x-api-key'] = this.apiKey;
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
      if (typeof id !== 'string' || id === '') {
        continue;
      }
      const displayName = (entry as { display_name?: unknown }).display_name;
      const maxInput = (entry as { max_input_tokens?: unknown }).max_input_tokens;
      models.push({
        id,
        displayName: typeof displayName === 'string' && displayName !== '' ? displayName : id,
        contextWindow: typeof maxInput === 'number' && Number.isInteger(maxInput) && maxInput > 0 ? maxInput : null,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      });
    }
    return models;
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    if (isAborted(signal)) {
      throw cancelled('Run cancelled before start');
    }
    const { system, messages } = toMessages(request);
    const maxTokens = request.maxOutputTokens ?? DEFAULT_MAX_TOKENS;
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: maxTokens,
      messages,
      stream: true,
    };
    // The API caches nothing unless asked. Breakpoints go after the tools, after the instructions
    // and at the end of the conversation, so each request reads what the previous one wrote.
    if (system !== undefined) {
      body['system'] = [{ type: 'text', text: system, cache_control: CACHE_CONTROL }];
    }
    if (request.tools !== undefined && request.tools.length > 0) {
      body['tools'] = request.tools.map((tool, index) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
        ...(index === request.tools!.length - 1 ? { cache_control: CACHE_CONTROL } : {}),
      }));
    }
    // Only a conversation is sent again: a one-off request would pay to write a cache nobody reads.
    if (body['tools'] !== undefined || messages.length > 1) markEnd(messages);
    // With tools the API requires the thinking blocks back on the next turn, and CAS does not
    // keep them: asking for thinking there would fail the second request.
    if (request.reasoning?.budgetTokens !== undefined && (request.tools?.length ?? 0) === 0) {
      // Extended thinking: budget_tokens requires temperature 1, so a custom
      // temperature is not forwarded when thinking is enabled (R1 decision).
      body['thinking'] = { type: 'enabled', budget_tokens: request.reasoning.budgetTokens };
    } else if (request.temperature !== undefined) {
      body['temperature'] = request.temperature;
    }
    // R1-UX.1 audit P2: connect/first-byte/inactivity deadlines bound a server
    // that leaves the connection open; the watchdog aborts the transport and
    // the stream releases the reader on every exit path (no busy thread).
    const watchdog = createStreamWatchdog(signal, this.timeouts);
    let generatedChars = 0;
    try {
      const response = await this.send(
        '/messages',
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
      const usage: StreamUsage = {
        inputTokens: null,
        outputTokens: null,
        cachedInputTokens: null,
        cacheCreationInputTokens: null,
      };
      const state: StreamState = {
        sawMessageStart: false,
        sawMessageDelta: false,
        sawMessageStop: false,
        malformedCall: false,
        toolBlocks: new Map(),
      };
      let stopReason: StopReason | null = null;
      for await (const message of parseSse(response.body, watchdog.signal)) {
        if (isAborted(signal)) {
          throw cancelled('Run cancelled during stream');
        }
        for (const event of decodeChunk(message, usage, state)) {
          if (event.type === 'stop') {
            stopReason = event.reason;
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
        if (state.sawMessageStop) {
          break;
        }
      }
      const sawMessage = state.sawMessageStart || state.sawMessageDelta || generatedChars > 0;
      if ((!state.sawMessageStop || !sawMessage) && !isAborted(signal)) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Stream ended before message_stop');
      }
      if ((state.malformedCall || state.toolBlocks.size > 0) &&
          (stopReason === null || stopReason === 'end_turn' || stopReason === 'tool_use')) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Malformed tool use in the response');
      }
      // The Messages API splits usage across message_start (input) and
      // message_delta (output); publish one exact usage event at the end.
      // Never emit after cancellation (R1-D5: no side effects post-cancel).
      if (!isAborted(signal) && usage.inputTokens !== null && usage.outputTokens !== null) {
        const event: {
          type: 'usage';
          inputTokens: number;
          outputTokens: number;
          cachedInputTokens?: number;
          cacheCreationInputTokens?: number;
          exact: boolean;
        } = {
          type: 'usage',
          // The API counts apart what its cache read or wrote: the input is all of it.
          inputTokens: usage.inputTokens + (usage.cachedInputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0),
          outputTokens: usage.outputTokens,
          exact: true,
        };
        if (usage.cachedInputTokens !== null) {
          event.cachedInputTokens = usage.cachedInputTokens;
        }
        if (usage.cacheCreationInputTokens !== null) {
          event.cacheCreationInputTokens = usage.cacheCreationInputTokens;
        }
        yield event;
      }
      if (!state.sawMessageDelta && !isAborted(signal)) {
        // No message_delta means no stop_reason was reported; still terminate
        // the sequence with a stop event (contract: every stream ends in stop).
        yield { type: 'stop', reason: 'end_turn' };
      } else if (stopReason === null && state.sawMessageDelta && !isAborted(signal)) {
        yield { type: 'stop', reason: 'end_turn' };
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
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Invalid Messages response');
    }
    const message = parsed as {
      type?: unknown;
      error?: { type?: unknown };
      content?: readonly { type?: unknown; text?: unknown }[];
      usage?: {
        input_tokens?: unknown;
        output_tokens?: unknown;
        cache_read_input_tokens?: unknown;
        cache_creation_input_tokens?: unknown;
      };
      stop_reason?: unknown;
    };
    if (message.type === 'error' || message.error != null) {
      throw mapProtocolError(undefined, message.error?.type, 'response');
    }
    if (typeof message.stop_reason !== 'string' || (!Array.isArray(message.content) && message.stop_reason !== 'refusal' && message.stop_reason !== 'max_tokens')) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Messages response is not terminal');
    }
    const texts: string[] = [];
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block.type === 'text' && typeof block.text === 'string') {
          texts.push(block.text);
        }
      }
    }
    const text = texts.join('');
    if (text !== '') {
      yield { type: 'text_delta', text };
    }
    const usage = message.usage;
    if (
      usage !== undefined &&
      typeof usage.input_tokens === 'number' &&
      typeof usage.output_tokens === 'number'
    ) {
      const read = typeof usage.cache_read_input_tokens === 'number' ? usage.cache_read_input_tokens : undefined;
      const written = typeof usage.cache_creation_input_tokens === 'number' ? usage.cache_creation_input_tokens : undefined;
      yield {
        type: 'usage',
        inputTokens: usage.input_tokens + (read ?? 0) + (written ?? 0),
        outputTokens: usage.output_tokens,
        ...(read === undefined ? {} : { cachedInputTokens: read }),
        ...(written === undefined ? {} : { cacheCreationInputTokens: written }),
        exact: true,
      };
    }
    const stopReason =
      typeof message.stop_reason === 'string' ? mapStopReason(message.stop_reason) : 'end_turn';
    yield { type: 'stop', reason: stopReason };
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

interface StreamState {
  sawMessageStart: boolean;
  sawMessageDelta: boolean;
  sawMessageStop: boolean;
  malformedCall: boolean;
  /** Tool-use blocks being assembled, keyed by content block index. */
  toolBlocks: Map<number, { id: string; name: string; json: string }>;
}

function* decodeChunk(message: SseMessage, usage: StreamUsage, state: StreamState): Generator<ModelEvent> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.data);
  } catch {
    throw new DomainError('INTERNAL', 'Malformed server-sent event payload');
  }
  const record = parsed as Record<string, unknown>;
  // R1-UX.1 audit P1/P2: SSE error objects (the `type: 'error'` event shape
  // and any raw `{error: ...}` payload) are classified by their protocol
  // type/code only; the remote `message` text is never published, and an
  // error object can no longer be ignored into an empty success.
  const errorField = record['error'];
  if (errorField !== undefined && errorField !== null) {
    const errorRecord =
      typeof errorField === 'object' ? (errorField as Record<string, unknown>) : undefined;
    throw mapProtocolError(errorRecord?.['code'], errorRecord?.['type'], 'stream');
  }
  const type = record['type'];
  if (type === 'message_start') {
    state.sawMessageStart = true;
    const messageUsage = (record['message'] as { usage?: Record<string, unknown> } | undefined)?.['usage'];
    if (messageUsage !== undefined && typeof messageUsage === 'object') {
      if (typeof messageUsage['input_tokens'] === 'number') {
        usage.inputTokens = messageUsage['input_tokens'];
      }
      if (typeof messageUsage['cache_read_input_tokens'] === 'number') {
        usage.cachedInputTokens = messageUsage['cache_read_input_tokens'];
      }
      if (typeof messageUsage['cache_creation_input_tokens'] === 'number') {
        usage.cacheCreationInputTokens = messageUsage['cache_creation_input_tokens'];
      }
    }
    return;
  }
  if (type === 'content_block_start') {
    const block = record['content_block'] as { type?: unknown; id?: unknown; name?: unknown } | undefined;
    if (block !== undefined && block !== null && block.type === 'tool_use') {
      const index = typeof record['index'] === 'number' ? record['index'] : 0;
      if (typeof block.id !== 'string' || typeof block.name !== 'string' || block.id === '' || block.name === '') {
        state.malformedCall = true;
        return;
      }
      state.toolBlocks.set(index, { id: block.id, name: block.name, json: '' });
    }
    return;
  }
  if (type === 'content_block_stop') {
    const index = typeof record['index'] === 'number' ? record['index'] : 0;
    const block = state.toolBlocks.get(index);
    if (block !== undefined) {
      state.toolBlocks.delete(index);
      yield { type: 'tool_call', id: block.id, name: block.name, arguments: block.json === '' ? '{}' : block.json };
    }
    return;
  }
  if (type === 'content_block_delta') {
    const delta = record['delta'] as { type?: unknown; text?: unknown; thinking?: unknown; partial_json?: unknown } | undefined;
    if (delta === undefined || typeof delta !== 'object') {
      return;
    }
    if (delta['type'] === 'input_json_delta' && typeof delta['partial_json'] === 'string') {
      const index = typeof record['index'] === 'number' ? record['index'] : 0;
      const block = state.toolBlocks.get(index);
      if (block !== undefined) {
        block.json += delta['partial_json'];
      }
      return;
    }
    if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string' && delta['text'] !== '') {
      yield { type: 'text_delta', text: delta['text'] };
      return;
    }
    if (
      delta['type'] === 'thinking_delta' &&
      typeof delta['thinking'] === 'string' &&
      delta['thinking'] !== ''
    ) {
      yield { type: 'reasoning_delta', text: delta['thinking'] };
    }
    return;
  }
  if (type === 'message_delta') {
    state.sawMessageDelta = true;
    const deltaUsage = record['usage'] as Record<string, unknown> | undefined;
    if (deltaUsage !== undefined && typeof deltaUsage['output_tokens'] === 'number') {
      usage.outputTokens = deltaUsage['output_tokens'];
    }
    const delta = record['delta'] as { stop_reason?: unknown } | undefined;
    if (delta !== undefined && typeof delta === 'object' && typeof delta['stop_reason'] === 'string') {
      yield { type: 'stop', reason: mapStopReason(delta['stop_reason']) };
    }
    return;
  }
  if (type === 'message_stop') {
    state.sawMessageStop = true;
    return;
  }
  // ping, content_block_start/stop and the `type: 'error'` event carry no
  // ModelEvent payload beyond the error classification handled above.
}