import { describe, expect, it } from 'vitest';
import { DomainError, modelEventSchema } from '@cas/protocol';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import { defineModelProviderContract } from '@cas/testing';
import type { ByteStream, ProviderFetch, ProviderFetchInit } from './http';
import { OpenAIProvider } from './openai.fixture';

/**
 * OpenAI Responses API adapter tests (block 2b). Same scaffolding as
 * openai-compatible.test.ts: fake fetch with fragmented SSE chunks. Wire
 * format follows the documented Responses API streaming contract:
 * response.output_text.delta / response.reasoning_*_text.delta /
 * response.completed / response.failed. No real credentials and no live
 * calls (AGENTS.md rule 7).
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

const happyPath = [
  'data: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}\n\n',
  'data: {"type":"response.output_text.delta","delta":"fake reply"}\n\n',
  'data: {"type":"response.completed","response":{"id":"resp_1","status":"completed","usage":{"input_tokens":12,"output_tokens":6,"input_tokens_details":{"cached_tokens":8}}}}\n\n',
];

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

function providerWith(chunks: readonly string[]): OpenAIProvider {
  const { fetchImpl } = makeFetch({ chunks });
  return new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
}

describe('openai responses: request building', () => {
  it('builds the request correctly (URL, method, headers, body)', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new OpenAIProvider({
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
      maxOutputTokens: 300,
      temperature: 0.7,
    };
    const events = await collectEvents(provider.stream(request, new AbortController().signal));

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    expect(call.url).toBe('https://fake.local/v1/responses');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers.authorization).toBe('Bearer sk-test-123');
    expect(call.init.headers['content-type']).toBe('application/json');
    expect(call.init.headers.accept).toBe('text/event-stream');
    const body = JSON.parse(call.init.body ?? '{}') as {
      model: string;
      stream: boolean;
      max_output_tokens: number;
      temperature: number;
      input: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('gpt-test');
    expect(body.stream).toBe(true);
    expect(body.max_output_tokens).toBe(300);
    expect(body.temperature).toBe(0.7);
    // Audit A-01 fix: only protocol-allowed roles reach the wire, verbatim.
    expect(body.input).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hello' },
    ]);
    const text = events
      .filter((event) => event.type === 'text_delta')
      .map((event) => (event.type === 'text_delta' ? event.text : ''))
      .join('');
    expect(text).toBe('fake reply');
    expect(events).toContainEqual({
      type: 'usage',
      inputTokens: 12,
      outputTokens: 6,
      cachedInputTokens: 8,
      exact: true,
    });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('does not send authorization without an api key', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(calls[0]?.init.headers.authorization).toBeUndefined();
  });

  it('requests reasoning summary mode from the reasoning budget', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collectEvents(
      provider.stream(
        { ...baseRequest, reasoning: { budgetTokens: 1024 }, temperature: 0.4 },
        new AbortController().signal,
      ),
    );
    const body = JSON.parse(calls[0]?.init.body ?? '{}') as {
      reasoning?: { summary: string };
      temperature: number;
    };
    expect(body.reasoning).toEqual({ summary: 'detailed' });
    expect(body.temperature).toBe(0.4);
  });
});

describe('openai responses: errors and cancellation', () => {
  it('rejects non-2xx responses with a typed error carrying the status', async () => {
    const { fetchImpl } = makeFetch({ status: 429, json: { error: { message: 'rate limited' } } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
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
    const { fetchImpl } = makeFetch({ status: 400, json: { error: { message: 'context window exceeded' } } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'CONTEXT_OVERFLOW' });
  });

  it('does not call fetch when aborted before sending', async () => {
    const { fetchImpl, calls } = makeFetch({ chunks: happyPath });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(
      collectEvents(provider.stream(baseRequest, controller.signal)),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(calls).toHaveLength(0);
  });

  it('cancels cooperatively when aborted during the request', async () => {
    const { fetchImpl } = makeFetch({ chunks: happyPath, delayMs: 200 });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('wraps network failures in a retryable CONNECTIVITY error', async () => {
    const { fetchImpl } = makeFetch({ throwNetwork: true });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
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

describe('openai responses: SSE streaming', () => {
  it('reassembles deltas split mid-line across chunks', async () => {
    const provider = providerWith([
      'data: {"type":"response.output_text',
      '.delta","delta":"frag"}\n',
      '\n',
      'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":1,"output_tokens":1}}}\n\n',
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'text_delta', text: 'frag' });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('maps reasoning summary and raw reasoning deltas to reasoning_delta', async () => {
    const provider = providerWith([
      'data: {"type":"response.reasoning_summary_text.delta","delta":"thinking..."}\n\n',
      'data: {"type":"response.reasoning_text.delta","delta":"more thinking"}\n\n',
      ...happyPath.slice(1),
    ]);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toContainEqual({ type: 'reasoning_delta', text: 'thinking...' });
    expect(events).toContainEqual({ type: 'reasoning_delta', text: 'more thinking' });
  });

  it('maps incomplete statuses to stop reasons', async () => {
    const cases: ReadonlyArray<[string, ModelEvent]> = [
      ['max_output_tokens', { type: 'stop', reason: 'max_tokens' }],
      ['content_filter', { type: 'stop', reason: 'content_filter' }],
      ['something_else', { type: 'stop', reason: 'other' }],
    ];
    for (const [reason, expected] of cases) {
      const provider = providerWith([
        `data: {"type":"response.completed","response":{"status":"incomplete","incomplete_details":{"reason":"${reason}"}}}\n\n`,
      ]);
      const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
      expect(events).toContainEqual(expected);
    }
  });

  it('maps response.failed errors to typed domain errors', async () => {
    const cases: ReadonlyArray<[string, string, string]> = [
      ['rate_limit_exceeded', 'RATE_LIMITED', 'response error: rate limited by the provider'],
      ['insufficient_quota', 'RATE_LIMITED', 'response error: rate limited by the provider'],
      ['server_error', 'PROVIDER_UNAVAILABLE', 'response error: provider failure'],
    ];
    for (const [code, expected, expectedMessage] of cases) {
      const provider = providerWith([
        `data: {"type":"response.failed","response":{"error":{"code":"${code}","message":"boom"}}}\n\n`,
      ]);
      await expect(
        collectEvents(provider.stream(baseRequest, new AbortController().signal)),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(DomainError);
        expect((error as DomainError).code).toBe(expected);
        // R1-UX.1 audit P1: the remote message is never published; the
        // message is CAS-generated.
        expect((error as DomainError).message).toBe(expectedMessage);
        expect((error as DomainError).message).not.toContain('boom');
        return true;
      });
    }
  });

  it('tolerates a trailing [DONE] sentinel', async () => {
    const provider = providerWith([...happyPath, 'data: [DONE]\n\n']);
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('rejects a DONE marker without a Responses terminal event', async () => {
    const provider = providerWith(['data: [DONE]\n\n']);
    await expect(collectEvents(provider.stream(baseRequest, new AbortController().signal)))
      .rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('throws PROVIDER_UNAVAILABLE when the stream ends before completion', async () => {
    const provider = providerWith(['data: {"type":"response.created","response":{"status":"in_progress"}}\n\n']);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', message: 'Stream ended before completion' });
  });

  it('throws INTERNAL on malformed SSE payloads', async () => {
    const provider = providerWith(['data: {oops\n\n', ...happyPath.slice(1)]);
    await expect(
      collectEvents(provider.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'INTERNAL', message: 'Malformed server-sent event payload' });
  });

  it('throws CANCELLED when aborted mid-stream', async () => {
    const controller = new AbortController();
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode('data: {"type":"response.output_text.delta","delta":"a"}\n\n');
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        yield encoder.encode('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');
      },
    };
    const fetchImpl: ProviderFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
      body: stream,
    });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const pending = collectEvents(provider.stream(baseRequest, controller.signal));
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('falls back to a single completion when the server returns no stream body', async () => {
    const { fetchImpl } = makeFetch({
      json: {
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: 'plain' }, { type: 'output_text', text: ' reply' }],
          },
        ],
        usage: { input_tokens: 3, output_tokens: 2 },
        status: 'completed',
      },
    });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collectEvents(provider.stream(baseRequest, new AbortController().signal));
    expect(events).toEqual([
      { type: 'text_delta', text: 'plain reply' },
      { type: 'usage', inputTokens: 3, outputTokens: 2, exact: true },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });

  it('maps incomplete and failed statuses in the non-streaming completion', async () => {
    const incomplete = makeFetch({
      json: { output: [], status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } },
    });
    const providerA = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl: incomplete.fetchImpl });
    const events = await collectEvents(providerA.stream(baseRequest, new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'max_tokens' });

    const failed = makeFetch({ json: { output: [], status: 'failed', error: { code: 'insufficient_quota', message: 'quota' } } });
    const providerB = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl: failed.fetchImpl });
    await expect(
      collectEvents(providerB.stream(baseRequest, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('openai responses: model discovery and health', () => {
  it('lists models with conservative unknown limits', async () => {
    const { fetchImpl, calls } = makeFetch({
      json: { data: [{ id: 'model-a' }, { id: 42 }] },
    });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const models = await provider.listModels(new AbortController().signal);
    expect(calls[0]?.url).toBe('https://fake.local/v1/models');
    expect(models).toEqual([
      {
        id: 'model-a',
        displayName: 'model-a',
        contextWindow: null,
        maxOutputTokens: null,
        capabilities: ['streaming'],
        source: 'provider_api',
      },
    ]);
  });

  it('rejects listModels with AUTH_INVALID on 401', async () => {
    const { fetchImpl } = makeFetch({ status: 401, json: { error: 'invalid key' } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'AUTH_INVALID',
    });
  });

  it('rejects listModels with INTERNAL on invalid JSON', async () => {
    const { fetchImpl } = makeFetch({ jsonInvalid: true });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(provider.listModels(new AbortController().signal)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  it('healthCheck reports ok with latency and model count', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [{ id: 'm' }] } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.modelsFound).toBe(1);
  });

  it('healthCheck reports failures without throwing', async () => {
    const { fetchImpl } = makeFetch({ status: 500, json: { error: 'down' } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const result = await provider.healthCheck(new AbortController().signal);
    expect(result.ok).toBe(false);
    // R1-UX.1 audit P1: remote bodies never reach the probe result; the
    // detail is a CAS-generated, classification-derived message.
    expect(result.detail).toBe('HTTP 500: request failed');
    expect(result.detail).not.toContain('down');
  });

  it('healthCheck propagates cancellation', async () => {
    const { fetchImpl } = makeFetch({ json: { data: [] } });
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(provider.healthCheck(controller.signal)).rejects.toMatchObject({
      code: 'CANCELLED',
    });
  });
});

describe('openai responses: contract suite', () => {
  defineModelProviderContract([
    {
      name: 'OpenAIProvider (fake fetch)',
      create: () => {
        const { fetchImpl } = makeFetch({
          chunks: happyPath,
          json: { data: [{ id: 'contract-model' }] },
        });
        return new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
      },
    },
  ]);
});