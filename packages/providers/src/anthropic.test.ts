import { describe, expect, it } from 'vitest';
import { DomainError, modelEventSchema } from '@cas/protocol';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import { defineModelProviderContract } from '@cas/testing';
import type { ByteStream, ProviderFetch, ProviderFetchInit } from './http';
import { AnthropicProvider } from './anthropic.fixture';

/**
 * Anthropic Messages API adapter tests (block 2b). Same scaffolding as
 * openai-compatible.test.ts: fake fetch with fragmented SSE chunks. Wire
 * format follows the documented Messages API streaming contract:
 * event: message_start / content_block_delta / message_delta / message_stop /
 * error, with usage split across message_start (input) and message_delta
 * (output). No real credentials and no live calls (AGENTS.md rule 7).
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

function evt(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

const happyPath = [
  evt('message_start', {
    type: 'message_start',
    message: { usage: { input_tokens: 10, cache_read_input_tokens: 4 } },
  }),
  evt('content_block_start', {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  }),
  evt('content_block_delta', {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: 'fake reply' },
  }),
  evt('content_block_stop', { type: 'content_block_stop', index: 0 }),
  evt('message_delta', {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn' },
    usage: { output_tokens: 5 },
  }),
  evt('message_stop', { type: 'message_stop' }),
];

const baseRequest: ModelRequest = {
  model: 'claude-test',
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

function providerWith(chunks: readonly string[]): AnthropicProvider {
  const { fetchImpl } = makeFetch({ chunks });
  return new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
}

describe('anthropic: request building', () => {
  it('builds the request correctly (URL, method, headers, body)', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({
      baseUrl: 'https://fake.local/v1/',
      apiKey: 'sk-ant-test',
      fetchImpl,
    });
    const request: ModelRequest = {
      model: 'claude-test',
      messages: [
        { role: 'system', parts: [{ type: 'text', text: 'be brief' }] },
        { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
      ],
      maxOutputTokens: 500,
      temperature: 0.3,
    };
    const events = await collectEvents(provider.stream(request, new AbortController().signal));

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    expect(call.url).toBe('https://fake.local/v1/messages');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers['x-api-key']).toBe('sk-ant-test');
    expect(call.init.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.init.headers['content-type']).toBe('application/json');
    expect(call.init.headers.accept).toBe('text/event-stream');
    const body = JSON.parse(call.init.body ?? '{}') as {
      model: string;
      max_tokens: number;
      stream: boolean;
      system?: string;
      messages: Array<{ role: string; content: string }>;
      temperature?: number;
    };
    expect(body.model).toBe('claude-test');
    expect(body.max_tokens).toBe(500);
    expect(body.stream).toBe(true);
    // The Messages API takes `system` separately from `messages`.
    expect(body.system).toEqual([{ type: 'text', text: 'be brief', cache_control: { type: 'ephemeral' } }]);
    // Audit A-01 fix: only protocol-allowed roles reach the wire, verbatim.
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
    expect(body.temperature).toBe(0.3);
    const text = events
      .filter((event) => event.type === 'text_delta')
      .map((event) => (event.type === 'text_delta' ? event.text : ''))
      .join('');
    expect(text).toBe('fake reply');
    expect(events.some((event) => event.type === 'stop')).toBe(true);
    // Usage split across message_start (input) + message_delta (output).
    expect(events).toContainEqual({
      type: 'usage',
      inputTokens: 14,
      outputTokens: 5,
      cachedInputTokens: 4,
      exact: true,
    });
  });

  it('does not send x-api-key without an api key', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(calls[0]?.init.headers['x-api-key']).toBeUndefined();
  });

  it('sends the conservative default max_tokens when the runtime reserves none', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as { max_tokens: number };
    expect(body.max_tokens).toBe(4096);
  });

  it('enables extended thinking from the reasoning budget and drops temperature', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(
      provider.stream(
        { ...baseRequest, reasoning: { budgetTokens: 2048 }, temperature: 0.2 },
        new AbortController().signal,
      ),
    );
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as {
      thinking?: { type: string; budget_tokens: number };
      temperature?: number;
    };
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
    // budget_tokens requires temperature 1 on the wire; never forward a custom one.
    expect(body.temperature).toBeUndefined();
  });

  it('keeps assistant history verbatim and concatenates multiple system messages', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(
      provider.stream(
        {
          model: 'claude-test',
          messages: [
            { role: 'system', parts: [{ type: 'text', text: 'rule one' }] },
            { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
            { role: 'assistant', parts: [{ type: 'text', text: 'hi there' }] },
            { role: 'system', parts: [{ type: 'text', text: 'rule two' }] },
          ],
        },
        new AbortController().signal,
      ),
    );
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as {
      system?: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.system).toEqual([{ type: 'text', text: 'rule one\n\nrule two', cache_control: { type: 'ephemeral' } }]);
    expect(body.messages).toEqual([
      { role: 'user', content: 'hello' },
      // A conversation is cached up to its end; a single message is not.
      { role: 'assistant', content: [{ type: 'text', text: 'hi there', cache_control: { type: 'ephemeral' } }] },
    ]);
  });
});

describe('anthropic: errors and cancellation', () => {
  it('rejects non-2xx responses with a typed error carrying the status', async () => {
    const { fetchImpl } = makeFetch({ status: 429, json: { error: 'rate limited' } });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(collectEvents(provider.stream(baseRequest, new AbortController().signal))).rejects.toSatisfy(
      (error: unknown) => {
        expect(error).toBeInstanceOf(DomainError);
        expect((error as DomainError).code).toBe('RATE_LIMITED');
        expect((error as DomainError).message).toMatch(/429/);
        return true;
      },
    );
  });

  it('classifies context-overflow 400s from the error body', async () => {
    const { fetchImpl } = makeFetch({
      status: 400,
      json: { error: { type: 'invalid_request_error', message: 'context window exceeded' } },
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'CONTEXT_OVERFLOW' });
  });

  it('does not call fetch when aborted before sending', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(collectEvents(provider.stream(baseRequest, controller.signal))).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    expect(calls).toHaveLength(0);
  });

  it('cancels cooperatively when aborted during the request', async () => {
    const { fetchImpl } = makeFetch({ chunks: happyPath, delayMs: 200 });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('wraps network failures in a retryable CONNECTIVITY error', async () => {
    const { fetchImpl } = makeFetch({ throwNetwork: true });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(collectEvents(provider.stream(baseRequest, new AbortController().signal))).rejects.toSatisfy(
      (error: unknown) => {
        expect(error).toBeInstanceOf(DomainError);
        expect((error as DomainError).code).toBe('CONNECTIVITY');
        expect((error as DomainError).retryable).toBe(true);
        expect((error as DomainError).message).toBe('connection to the provider failed');
        return true;
      },
    );
  });
});

describe('anthropic: SSE streaming', () => {
  it('reassembles events split mid-line across chunks', async () => {
    const provider = providerWith([
      'event: content',
      '_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"frag"}}\n',
      '\n',
      evt('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: { output_tokens: 2 },
      }),
      evt('message_stop', { type: 'message_stop' }),
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'text_delta', text: 'frag' });
    expect(events.some((event) => event.type === 'stop')).toBe(true);
  });

  it('maps thinking deltas to reasoning_delta', async () => {
    const provider = providerWith([
      evt('content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'thinking...' },
      }),
      ...happyPath.slice(2),
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'reasoning_delta', text: 'thinking...' });
  });

  it('maps stop_reason values from message_delta', async () => {
    const cases: ReadonlyArray<[string, ModelEvent]> = [
      ['max_tokens', { type: 'stop', reason: 'max_tokens' }],
      ['refusal', { type: 'stop', reason: 'content_filter' }],
      ['stop_sequence', { type: 'stop', reason: 'end_turn' }],
      ['tool_use', { type: 'stop', reason: 'tool_use' }],
      ['weird', { type: 'stop', reason: 'other' }],
    ];
    for (const [stopReason, expected] of cases) {
      const provider = providerWith([
        evt('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: stopReason },
          usage: { output_tokens: 1 },
        }),
        evt('message_stop', { type: 'message_stop' }),
      ]);
      const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
      expect(events).toContainEqual(expected);
    }
  });

  it('ignores ping and lifecycle events without emitting payloads', async () => {
    const provider = providerWith([
      evt('ping', { type: 'ping' }),
      ...happyPath,
      evt('ping', { type: 'ping' }),
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text_delta', text: 'fake reply' },
      { type: 'stop', reason: 'end_turn' },
      // The input is all of it: what the API read from its cache included.
      { type: 'usage', inputTokens: 14, outputTokens: 5, cachedInputTokens: 4, exact: true },
    ]);
  });

  it('maps in-stream error events to typed domain errors', async () => {
    const cases: ReadonlyArray<[string, string, boolean, string]> = [
      ['overloaded_error', 'PROVIDER_UNAVAILABLE', true, 'stream error: provider failure'],
      ['rate_limit_error', 'RATE_LIMITED', true, 'stream error: rate limited by the provider'],
      ['authentication_error', 'AUTH_INVALID', false, 'stream error: authentication failed'],
      ['invalid_request_error', 'INVALID_REQUEST', false, 'stream error: invalid request'],
    ];
    for (const [errorType, code, retryable, expectedMessage] of cases) {
      const provider = providerWith([
        evt('error', { type: 'error', error: { type: errorType, message: 'boom' } }),
      ]);
      await expect(
        collectEvents(provider.stream(baseRequest, new AbortController().signal)),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(DomainError);
        expect((error as DomainError).code).toBe(code);
        expect((error as DomainError).retryable).toBe(retryable);
        // R1-UX.1 audit P1: the remote message is never published; the
        // message is CAS-generated.
        expect((error as DomainError).message).toBe(expectedMessage);
        expect((error as DomainError).message).not.toContain('boom');
        return true;
      });
    }
  });

  it('throws INTERNAL on malformed SSE payloads', async () => {
    const provider = providerWith(['event: content_block_delta\ndata: {oops\n\n', ...happyPath.slice(4)]);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'INTERNAL', message: 'Malformed server-sent event payload' });
  });

  it('throws PROVIDER_UNAVAILABLE when the stream ends before message_stop', async () => {
    const provider = providerWith([
      evt('content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'partial' },
      }),
      evt('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: { output_tokens: 1 },
      }),
    ]);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', message: 'Stream ended before message_stop' });
  });

  it('throws CANCELLED when aborted mid-stream', async () => {
    const controller = new AbortController();
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode(
          evt('content_block_delta', {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'a' },
          }),
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        yield encoder.encode(evt('message_stop', { type: 'message_stop' }));
      },
    };
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
      body: stream,
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('falls back to a single completion when the server returns no stream body', async () => {
    const { fetchImpl } = makeFetch({
      json: {
        content: [{ type: 'text', text: 'plain reply' }],
        usage: { input_tokens: 3, output_tokens: 2 },
        stop_reason: 'end_turn',
      },
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text_delta', text: 'plain reply' },
      { type: 'usage', inputTokens: 3, outputTokens: 2, exact: true },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });

  it('maps stop_reason in the non-streaming completion', async () => {
    const { fetchImpl } = makeFetch({
      json: { content: [{ type: 'text', text: 'x' }], stop_reason: 'max_tokens' },
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'max_tokens' });
  });
});

describe('anthropic: model discovery and health', () => {
  it('lists models with display names and input limits when reported', async () => {
    const { fetchImpl, calls } = makeFetch({
      json: {
        data: [
          { id: 'claude-a', display_name: 'Claude A', max_input_tokens: 200_000 },
          { id: 'claude-b' },
          { id: 42 },
        ],
      },
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const models = await provider.listModels(new AbortController().signal);
    expect(calls[0]?.url).toBe('https://fake.local/v1/models');
    expect(models).toEqual([
      {
        id: 'claude-a',
        displayName: 'Claude A',
        contextWindow: 200_000,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      },
      {
        id: 'claude-b',
        displayName: 'claude-b',
        contextWindow: null,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      },
    ]);
  });

  it('rejects listModels with AUTH_INVALID on 401', async () => {
    const { fetchImpl } = makeFetch({ status: 401, json: { error: 'invalid key' } });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'AUTH_INVALID',
    });
  });

  it('rejects listModels with INTERNAL on invalid JSON', async () => {
    const { fetchImpl } = makeFetch({ jsonInvalid: true });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  it('healthCheck reports ok with latency and model count', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [{ id: 'm' }] } });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.modelsFound).toBe(1);
  });

  it('healthCheck reports failures without throwing', async () => {
    const { fetchImpl } = makeFetch({ status: 500, json: { error: 'down' } });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(false);
    // R1-UX.1 audit P1: remote bodies never reach the probe result; the
    // detail is a CAS-generated, classification-derived message.
    expect(result.detail).toBe('HTTP 500: request failed');
    expect(result.detail).not.toContain('down');
  });

  it('healthCheck propagates cancellation', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [] } });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(provider.healthCheck(controller.signal)).rejects.toMatchObject({
      code: 'CANCELLED',
    });
  });
});

describe('anthropic: contract suite', () => {
  defineModelProviderContract([
    {
      name: 'AnthropicProvider (fake fetch)',
      create: () => {
        const { fetchImpl } = makeFetch({
          chunks: happyPath,
          json: { data: [{ id: 'contract-model' }] },
        });
        return new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
      },
    },
  ]);
});
/**
 * R3.1 E1 investigation, simulated transport only (no live call). This records
 * what the adapter does today with extended thinking and tools; no behavior is
 * changed until the preservation of signed blocks is approved.
 */
describe('anthropic: extended thinking with tools (R3.1 known limitation)', () => {
  it('does not replay the signed thinking block with the tool_use of the same turn', async () => {
    const block = (index: number, contentBlock: unknown, deltas: readonly unknown[]) => [
      evt('content_block_start', { type: 'content_block_start', index, content_block: contentBlock }),
      ...deltas.map((delta) => evt('content_block_delta', { type: 'content_block_delta', index, delta })),
      evt('content_block_stop', { type: 'content_block_stop', index }),
    ];
    const { fetchImpl, calls } = makeFetch({
      chunks: [
        evt('message_start', { type: 'message_start', message: { usage: { input_tokens: 1 } } }),
        ...block(0, { type: 'thinking', thinking: '', signature: '' }, [
          { type: 'thinking_delta', thinking: 'need the file' },
          { type: 'signature_delta', signature: 'fake-signature' },
        ]),
        ...block(1, { type: 'tool_use', id: 'toolu_1', name: 'fs__read_file', input: {} }, [
          { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' },
        ]),
        evt('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'tool_use' },
          usage: { output_tokens: 1 },
        }),
        evt('message_stop', { type: 'message_stop' }),
      ],
    });
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const thinking: ModelRequest = { ...baseRequest, reasoning: { budgetTokens: 2048 } };

    const events = await collectEvents(provider.stream(thinking, new AbortController().signal));
    expect(JSON.stringify(events)).not.toContain('fake-signature');

    await collectEvents(
      provider.stream(
        {
          ...thinking,
          messages: [
            ...thinking.messages,
            {
              role: 'assistant',
              parts: [
                { type: 'tool_call', id: 'toolu_1', name: 'fs__read_file', arguments: '{"path":"a.txt"}' },
              ],
            },
            {
              role: 'tool',
              parts: [
                { type: 'tool_result', callId: 'toolu_1', name: 'fs__read_file', text: 'x', isError: false },
              ],
            },
          ],
        },
        new AbortController().signal,
      ),
    );
    const body = JSON.parse(calls[1]?.init.body ?? '{}') as {
      thinking?: unknown;
      messages: { role: string; content: unknown }[];
    };
    expect(body.thinking).toBeDefined();
    expect(body.messages[1]?.content).toEqual([
      { type: 'tool_use', id: 'toolu_1', name: 'fs__read_file', input: { path: 'a.txt' } },
    ]);
  });
});
