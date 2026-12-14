import { describe, expect, it } from 'vitest';
import { DomainError, modelEventSchema } from '@cas/protocol';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import { defineModelProviderContract } from '@cas/testing';
import type { ByteStream, ProviderFetch, ProviderFetchInit } from './http';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';

/**
 * Parity port of the experimental core's test/openai-adapter.test.ts
 * (audit §6: "la clasificación HTTP y sus pruebas se usan como
 * especificación"). Adaptations, registered in R1-PROGRESO.md:
 * - "modelo por defecto del adaptador" and "sin modelo lanza InferenceError"
 *   do not apply: ModelRequest.model is required by the R1 protocol schema,
 *   so the invalid-model branch is guarded upstream (protocol tests).
 * - "integrado en el orquestador" moves to the runtime block (block 3).
 * - Error types: InferenceError/CancellationError → DomainError (R1-D1);
 *   the network-failure message keeps the original cause text instead of the
 *   core's fixed 'fallo de red' string.
 * New R1 coverage: SSE streaming (fragmented chunks, reasoning, usage,
 * finish reasons, protocol errors), model discovery, health check and the
 * @cas/testing contract suite.
 */

interface FakeFetchCall {
  readonly url: string;
  readonly init: ProviderFetchInit;
}

const encoder = new TextEncoder();

function sseStream(chunks: readonly string[]): ByteStream {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      for (const chunk of chunks) {
        yield encoder.encode(chunk);
      }
    },
  };
}

interface FakeFetchOptions {
  readonly chunks?: readonly string[];
  readonly json?: unknown;
  readonly jsonInvalid?: boolean;
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly delayMs?: number;
  readonly throwNetwork?: boolean;
}

function makeFetch(options: FakeFetchOptions = {}): {
  fetchImpl: ProviderFetch;
  calls: FakeFetchCall[];
} {
  const calls: FakeFetchCall[] = [];
  const fetchImpl: ProviderFetch = async (url, init) => {
    calls.push({ url, init });
    if (options.throwNetwork === true) {
      throw new Error('ECONNREFUSED');
    }
    if (options.delayMs !== undefined && options.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, options.delayMs);
        init.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
          },
          { once: true },
        );
      });
    }
    const status = options.status ?? 200;
    const bodyText =
      options.chunks !== undefined
        ? options.chunks.join('')
        : options.jsonInvalid === true
          ? '{not json'
          : JSON.stringify(options.json ?? {});
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? 'OK' : 'Error',
      headers,
      json: async () => {
        if (options.jsonInvalid === true) {
          return JSON.parse('{not json');
        }
        if (options.json !== undefined) {
          return options.json;
        }
        return JSON.parse(bodyText);
      },
      text: async () => bodyText,
      body: options.chunks !== undefined ? sseStream(options.chunks) : null,
    };
  };
  return { fetchImpl, calls };
}

const baseRequest: ModelRequest = {
  model: 'gpt-test',
  messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
};

async function collectEvents(events: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const collected: ModelEvent[] = [];
  for await (const event of events) {
    modelEventSchema.parse(event);
    collected.push(event);
  }
  return collected;
}

const sseReply = [
  'data: {"choices":[{"delta":{"content":"fake reply"}}]}\n\n',
  'data: [DONE]\n\n',
];

describe('openai-compatible: parity with the core adapter', () => {
  it('builds the request correctly (URL, method, headers, body)', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: sseReply });
    const provider = new OpenAICompatibleProvider({
      baseUrl: 'https://fake.local/v1/',
      apiKey: 'sk-test-123',
      fetchImpl,
    });
    const request: ModelRequest = {
      model: 'gpt-test',
      messages: [
        { role: 'system', parts: [{ type: 'text', text: 'be brief' }] },
        { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
      ],
    };
    const events = await collectEvents(provider.stream(request, new AbortController().signal));

    expect(calls.length).toBe(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    expect(call.url).toBe('https://fake.local/v1/chat/completions');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers.authorization).toBe('Bearer sk-test-123');
    expect(call.init.headers['content-type']).toBe('application/json');
    expect(call.init.headers.accept).toBe('text/event-stream');
    const body = JSON.parse(call.init.body ?? '{}') as {
      model: string;
      stream: boolean;
      stream_options: { include_usage: boolean };
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('gpt-test');
    expect(body.stream).toBe(true);
    expect(body.stream_options.include_usage).toBe(true);
    // Audit A-01 fix: only protocol-allowed roles reach the wire, verbatim.
    expect(body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hello' },
    ]);
    const text = events
      .filter((event) => event.type === 'text_delta')
      .map((event) => (event.type === 'text_delta' ? event.text : ''))
      .join('');
    expect(text).toBe('fake reply');
    expect(events.at(-1)?.type).toBe('stop');
  });

  it('does not send authorization without an api key', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: sseReply });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    const call = calls[0];
    expect(call).toBeDefined();
    expect(call?.init.headers.authorization).toBeUndefined();
  });

  it('forwards maxOutputTokens and temperature', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: sseReply });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await collectEvents(
      provider.stream(
        { ...baseRequest, maxOutputTokens: 100, temperature: 0.5 },
        new AbortController().signal,
      ),
    );
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as {
      max_tokens: number;
      temperature: number;
    };
    expect(body.max_tokens).toBe(100);
    expect(body.temperature).toBe(0.5);
  });

  it('rejects non-2xx responses with a typed error carrying the status', async () => {
    const { fetchImpl } = makeFetch({ status: 429, json: { error: 'rate limited' } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('RATE_LIMITED');
      expect((error as DomainError).message).toMatch(/429/);
      return true;
    });
  });

  it('classifies context-overflow 400s from the error body', async () => {
    const { fetchImpl } = makeFetch({ status: 400, json: { error: 'context window exceeded' } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'CONTEXT_OVERFLOW' });
  });

  it('does not call fetch when aborted before sending', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: sseReply });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(
      collectEvents(provider.stream(baseRequest, controller.signal)),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(calls.length).toBe(0);
  });

  it('cancels cooperatively when aborted during the request', async () => {
    const { fetchImpl } = makeFetch({ chunks: sseReply, delayMs: 200 });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const controller = new AbortController();
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('wraps network failures in a retryable CONNECTIVITY error', async () => {
    const { fetchImpl } = makeFetch({ throwNetwork: true });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('CONNECTIVITY');
      expect((error as DomainError).retryable).toBe(true);
      expect((error as DomainError).message).toBe('connection to the provider failed');
      return true;
    });
  });
});
describe('openai-compatible: SSE streaming', () => {
  const providerWith = (chunks: readonly string[]): { provider: OpenAICompatibleProvider; calls: FakeFetchCall[] } => {
    const { fetchImpl, calls } = makeFetch({ chunks });
    return {
      provider: new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl }),
      calls,
    };
  };

  it('reassembles content split mid-line across chunks', async () => {
    const { provider } = providerWith([
      'data: {"choi',
      'ces":[{"delta":{"content":"frag"}}]}\n',
      '\ndata: [DONE]\n\n',
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'text_delta', text: 'frag' });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('maps finish_reason values to stop reasons', async () => {
    const cases: ReadonlyArray<[string, ModelEvent]> = [
      ['length', { type: 'stop', reason: 'max_tokens' }],
      ['content_filter', { type: 'stop', reason: 'content_filter' }],
      ['tool_calls', { type: 'stop', reason: 'tool_use' }],
      ['weird', { type: 'stop', reason: 'other' }],
    ];
    for (const [finishReason, expected] of cases) {
      const { provider } = providerWith([
        `data: {"choices":[{"delta":{},"finish_reason":"${finishReason}"}]}\n\n`,
        'data: [DONE]\n\n',
      ]);
      const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
      expect(events).toContainEqual(expected);
    }
  });

  it('emits reasoning deltas when the provider exposes reasoning_content', async () => {
    const { provider } = providerWith([
      'data: {"choices":[{"delta":{"reasoning_content":"thinking..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"answer"}}],"finish_reason":"stop"}\n\n',
      'data: [DONE]\n\n',
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'reasoning_delta', text: 'thinking...' });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('emits exact usage when the server reports it after finish_reason', async () => {
    const { provider } = providerWith([
      'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":4}}}\n\n',
      'data: [DONE]\n\n',
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({
      type: 'usage',
      inputTokens: 10,
      outputTokens: 5,
      cachedInputTokens: 4,
      exact: true,
    });
    const usageIndex = events.findIndex((event) => event.type === 'usage');
    const stopIndex = events.findIndex((event) => event.type === 'stop');
    expect(usageIndex).toBeGreaterThan(stopIndex);
  });

  it('throws INTERNAL on malformed SSE payloads', async () => {
    const { provider } = providerWith(['data: {oops\n\n', 'data: [DONE]\n\n']);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'INTERNAL', message: 'Malformed server-sent event payload' });
  });

  it('throws PROVIDER_UNAVAILABLE when the stream ends before completion', async () => {
    const { provider } = providerWith(['data: {"choices":[{"delta":{"content":"x"}}]}\n\n']);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('throws CANCELLED when aborted mid-stream', async () => {
    const controller = new AbortController();
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        yield encoder.encode('data: {"choices":[{"delta":{"content":"b"}}]}\n\n');
        yield encoder.encode('data: [DONE]\n\n');
      },
    };
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
      body: stream,
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('falls back to a single completion when the server returns no stream body', async () => {
    const { fetchImpl } = makeFetch({
      json: {
        choices: [{ message: { content: 'plain reply' } }],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      },
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text_delta', text: 'plain reply' },
      { type: 'usage', inputTokens: 3, outputTokens: 2, exact: true },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });

  it('dispatches an application/json response WITH a body to the JSON path (audit P2)', async () => {
    // Audit defect: "Una respuesta HTTP JSON normal de fetch tiene cuerpo y
    // termina en el parser SSE". The body is present AND the Content-Type is
    // JSON: the dispatch must pick the JSON completion path, not SSE.
    const jsonText = JSON.stringify({
      choices: [{ message: { content: 'plain reply' } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    });
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      headers: { 'content-type': 'application/json' },
      json: async () => JSON.parse(jsonText),
      text: async () => jsonText,
      body: sseStream([jsonText]),
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text_delta', text: 'plain reply' },
      { type: 'usage', inputTokens: 3, outputTokens: 2, exact: true },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });

  it('rejects an unexpected Content-Type with a typed error (audit P2)', async () => {
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      headers: { 'content-type': 'text/html' },
      json: async () => ({}),
      text: async () => '<html>gateway error</html>',
      body: sseStream(['<html>gateway error</html>']),
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'response content type is not supported for completions',
    });
  });

  it('types an SSE error object instead of ending in an empty success (audit P2)', async () => {
    // Audit defect: "El decodificador también ignora un objeto SSE de error
    // sin choices o usage. Si lo sigue [DONE], el stream puede finalizar con
    // éxito vacío." The remote message never reaches the error (audit P1).
    const { fetchImpl } = makeFetch({
      chunks: [
        'data: {"error":{"message":"CAS_SECRET_MARKER sensitive","code":"rate_limit_exceeded"}}\n\n',
        'data: [DONE]\n\n',
      ],
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('RATE_LIMITED');
      expect((error as DomainError).message).not.toContain('CAS_SECRET_MARKER');
      return true;
    });
  });

  it('maps a string SSE error payload to a transient provider failure', async () => {
    const { fetchImpl } = makeFetch({
      chunks: ['data: {"error":"CAS_SECRET_MARKER down"}\n\n', 'data: [DONE]\n\n'],
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('PROVIDER_UNAVAILABLE');
      expect((error as DomainError).message).not.toContain('CAS_SECRET_MARKER');
      return true;
    });
  });

  it('classifies a deadline-fired stream as TIMEOUT, never success (audit P2)', async () => {
    // The server sends headers and one delta, then only keep-alive comments
    // (no events): the idle deadline must abort the transport and surface
    // TIMEOUT (the run fails). Comments never reset the idle deadline.
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
        for (let i = 0; i < 400; i += 1) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 5);
          });
          yield encoder.encode(': keep-alive\n\n');
        }
      },
    };
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      json: async () => ({}),
      text: async () => '',
      body: stream,
    });
    const provider = new OpenAICompatibleProvider({
      baseUrl: 'https://fake.local',
      fetchImpl,
      timeouts: { connectMs: 5000, firstByteMs: 5000, idleMs: 30 },
    });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('TIMEOUT');
      expect((error as DomainError).message).toBe(
        'provider stopped making progress within the inactivity deadline',
      );
      return true;
    });
  });

  it('a user cancellation during a stream is CANCELLED, not TIMEOUT (audit P2)', async () => {
    const controller = new AbortController();
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
        for (let i = 0; i < 400; i += 1) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 5);
          });
          yield encoder.encode(': keep-alive\n\n');
        }
      },
    };
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      json: async () => ({}),
      text: async () => '',
      body: stream,
    });
    const provider = new OpenAICompatibleProvider({
      baseUrl: 'https://fake.local',
      fetchImpl,
      timeouts: { connectMs: 5000, firstByteMs: 5000, idleMs: 2000 },
    });
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('openai-compatible: model discovery and health', () => {
  it('lists models from GET /models with conservative unknown limits', async () => {
    const { fetchImpl, calls } = makeFetch({
      json: { data: [{ id: 'model-a' }, { id: 'model-b' }, { id: 42 }] },
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const models = await provider.listModels(new AbortController().signal);
    expect(calls[0]?.url).toBe('https://fake.local/models');
    expect(models).toEqual([
      {
        id: 'model-a',
        displayName: 'model-a',
        contextWindow: null,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      },
      {
        id: 'model-b',
        displayName: 'model-b',
        contextWindow: null,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      },
    ]);
  });

  it('discovers valid context and image-input capability without deriving an output limit', async () => {
    const { fetchImpl } = makeFetch({
      json: { data: [
        null,
        { id: 'Qwen4-35B-A3B', meta: { n_ctx: 262144 }, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
        { id: 'bad-metadata', meta: { n_ctx: -100 }, architecture: { input_modalities: ['image', false] } },
        { id: 'image-output', architecture: { output_modalities: ['image'] } },
      ] },
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const models = await provider.listModels(new AbortController().signal);
    expect(models).toMatchObject([
      { id: 'Qwen4-35B-A3B', contextWindow: 262144, maxOutputTokens: null, capabilities: ['streaming', 'vision'] },
      { id: 'bad-metadata', contextWindow: null, maxOutputTokens: null, capabilities: ['streaming'] },
      { id: 'image-output', contextWindow: null, maxOutputTokens: null, capabilities: ['streaming'] },
    ]);
  });

  it('rejects listModels with AUTH_INVALID on 401', async () => {
    const { fetchImpl } = makeFetch({ status: 401, json: { error: 'invalid key' } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'AUTH_INVALID',
    });
  });

  it('rejects listModels with INTERNAL on invalid JSON', async () => {
    const { fetchImpl } = makeFetch({ jsonInvalid: true });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  it('healthCheck reports ok with latency and model count', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [{ id: 'm' }] } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.modelsFound).toBe(1);
  });

  it('healthCheck reports failures without throwing', async () => {
    const { fetchImpl } = makeFetch({ status: 500, json: { error: 'down' } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(false);
    // R1-UX.1 audit P1: remote bodies never reach the probe result; the
    // detail is a CAS-generated, classification-derived message.
    expect(result.detail).toBe('HTTP 500: request failed');
    expect(result.detail).not.toContain('down');
  });

  it('healthCheck propagates cancellation', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [] } });
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(provider.healthCheck(controller.signal)).rejects.toMatchObject({
      code: 'CANCELLED',
    });
  });
});

describe('openai-compatible: contract suite', () => {
  defineModelProviderContract([
    {
      name: 'OpenAICompatibleProvider (fake fetch)',
      create: () => {
        const { fetchImpl } = makeFetch({
          chunks: [
            'data: {"choices":[{"delta":{"content":"contract reply"}}]}\n\n',
            'data: [DONE]\n\n',
          ],
          json: { data: [{ id: 'contract-model' }] },
        });
        return new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
      },
    },
  ]);
});
describe('openai-compatible: usage details', () => {
  it('reports the reasoning part of the output without adding it again', async () => {
    const body = JSON.stringify({
      choices: [{ message: { content: 'x' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 90 }, completion_tokens_details: { reasoning_tokens: 30 } },
    });
    const provider = new OpenAICompatibleProvider({
      baseUrl: 'http://127.0.0.1:1/v1',
      fetchImpl: async () => ({ ok: true, status: 200, headers: { 'content-type': 'application/json' }, body: null, json: async () => JSON.parse(body) as unknown, text: async () => body }),
    });
    const events = [];
    for await (const event of provider.stream({ model: 'm', messages: [{ role: 'user', parts: [{ type: 'text', text: 'q' }] }] }, new AbortController().signal)) events.push(event);
    expect(events).toContainEqual({ type: 'usage', inputTokens: 100, outputTokens: 40, cachedInputTokens: 90, reasoningOutputTokens: 30, exact: true });
  });
});

describe('reasoning effort on a compatible endpoint', () => {
  it('sends it only when the request carries one, with off spelled as none', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl: ProviderFetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body!) as Record<string, unknown>);
      throw new Error('stop here');
    };
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local', fetchImpl });
    for (const effort of [undefined, 'low', 'off'] as const) {
      const request = { model: 'm', messages: [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'x' }] }], ...(effort === undefined ? {} : { reasoning: { effort } }) };
      await expect((async () => { for await (const _ of provider.stream(request, new AbortController().signal)) void _; })()).rejects.toThrow();
    }
    expect(bodies.map((body) => body['reasoning_effort'])).toEqual([undefined, 'low', 'none']);
  });
});
