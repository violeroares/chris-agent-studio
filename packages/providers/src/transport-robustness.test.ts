import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';
import { OpenAIProvider } from './openai.fixture';
import { AnthropicProvider } from './anthropic.fixture';
import { MAX_SSE_FRAME_CHARS } from './sse';

/**
 * R1-UX.1 audit P2 regression suite over the REAL fetch adapter (nodeFetch)
 * against a simulated server (audit: "Probar sobre el adaptador real de fetch
 * con servidor simulado"). Demanded scenarios: valid JSON, SSE error followed
 * by close, premature EOF, oversized frame and a provider that stops emitting.
 * A fired timeout must abort the transport, release the thread/connection and
 * never persist success (no stop event, typed TIMEOUT).
 */

const baseRequest: ModelRequest = {
  model: 'test-model',
  messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
};

/** Fake sensitive material that must never appear in a published message. */
const SENSITIVE_MARKER = 'CAS_FAKE_SECRET_MARKER_9f3a';

interface TestServer {
  readonly baseUrl: string;
  /** Connections the server observed closing (client abort → release). */
  readonly closedConnections: () => number;
  readonly close: () => Promise<void>;
}

async function startServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<TestServer> {
  let closed = 0;
  const server = createServer((req, res) => {
    handler(req, res);
  });
  server.on('connection', (socket) => {
    socket.on('close', () => {
      closed += 1;
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected a TCP address for the simulated server');
  }
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    closedConnections: () => closed,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the expected condition');
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

async function collectStream(
  provider: Pick<OpenAICompatibleProvider, 'stream'>,
  request: ModelRequest,
  signal: AbortSignal,
): Promise<{ events: ModelEvent[]; error: unknown }> {
  const events: ModelEvent[] = [];
  try {
    for await (const event of provider.stream(request, signal)) {
      events.push(event);
    }
    return { events, error: null };
  } catch (error) {
    return { events, error };
  }
}

function asDomainError(error: unknown): DomainError {
  expect(error).toBeInstanceOf(DomainError);
  return error as DomainError;
}

function sseHeaders(): Record<string, string> {
  return { 'content-type': 'text/event-stream' };
}

function deltaChunk(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
}

describe('inference transport robustness (real fetch adapter + simulated server)', () => {
  it('dispatches a valid JSON completion by Content-Type (never the SSE parser)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'json answer' } }],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        }),
      );
    });
    try {
      const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      expect(error).toBeNull();
      expect(events).toEqual([
        { type: 'text_delta', text: 'json answer' },
        { type: 'usage', inputTokens: 5, outputTokens: 3, exact: true },
        { type: 'stop', reason: 'end_turn' },
      ]);
    } finally {
      await server.close();
    }
  });

  it('rejects an unexpected response content type for completions', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>proxy error page</html>');
    });
    try {
      const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('PROVIDER_UNAVAILABLE');
      expect(domain.message).toBe('response content type is not supported for completions');
      expect(events).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('types an SSE error object followed by [DONE] without exposing remote material', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(
        `data: ${JSON.stringify({ error: { code: 'rate_limit_exceeded', message: SENSITIVE_MARKER } })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
    });
    try {
      const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('RATE_LIMITED');
      expect(domain.retryable).toBe(true);
      expect(domain.message).not.toContain(SENSITIVE_MARKER);
      // No false success: the stream must not end with a stop event.
      expect(events).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('fails a stream that ends before completion (premature EOF)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(deltaChunk('partial'));
      // No [DONE] and no finish_reason: the connection simply ends.
      res.end();
    });
    try {
      const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('PROVIDER_UNAVAILABLE');
      expect(domain.message).toBe('Stream ended before completion');
      expect(events).toEqual([{ type: 'text_delta', text: 'partial' }]);
    } finally {
      await server.close();
    }
  });

  it('fails an oversized SSE frame and releases the connection', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(`data: ${'x'.repeat(MAX_SSE_FRAME_CHARS + 64 * 1024)}\n\n`);
      // The server keeps the connection: the client must abort and release.
    });
    try {
      const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('PROVIDER_UNAVAILABLE');
      expect(domain.message).toBe('server-sent event frame exceeds the size limit');
      expect(events).toHaveLength(0);
      // Thread released: the aborted client destroys the socket.
      await waitFor(() => server.closedConnections() >= 1);
    } finally {
      await server.close();
    }
  });
});

describe('inference transport deadlines (real fetch adapter + simulated server)', () => {
  it('aborts with TIMEOUT when the provider never responds (connect deadline)', async () => {
    const server = await startServer(() => {
      // Accept the connection and stay silent: no headers, no body.
    });
    try {
      const provider = new OpenAICompatibleProvider({
        baseUrl: server.baseUrl,
        timeouts: { connectMs: 150, firstByteMs: 5_000, idleMs: 5_000 },
      });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('TIMEOUT');
      expect(domain.retryable).toBe(true);
      expect(domain.message).toBe('provider did not start responding within the deadline (it may still be loading the model)');
      // No false success: nothing was emitted and the thread was released.
      expect(events).toHaveLength(0);
      await waitFor(() => server.closedConnections() >= 1);
    } finally {
      await server.close();
    }
  });

  it('aborts with TIMEOUT when headers arrive but no event is emitted (first-byte)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.flushHeaders();
      // Silence after the headers: the provider stops emitting before the
      // first event (pathological prefill / stalled stream).
    });
    try {
      const provider = new OpenAICompatibleProvider({
        baseUrl: server.baseUrl,
        timeouts: { connectMs: 5_000, firstByteMs: 150, idleMs: 5_000 },
      });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('TIMEOUT');
      expect(domain.message).toBe('provider did not emit the first event within the deadline');
      expect(events).toHaveLength(0);
      await waitFor(() => server.closedConnections() >= 1);
    } finally {
      await server.close();
    }
  });

  it('aborts with TIMEOUT when the provider stops emitting mid-stream (idle)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(deltaChunk('partial'));
      // Then silence: the connection stays open but nothing more is emitted.
    });
    try {
      const provider = new OpenAICompatibleProvider({
        baseUrl: server.baseUrl,
        timeouts: { connectMs: 5_000, firstByteMs: 5_000, idleMs: 150 },
      });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      const domain = asDomainError(error);
      expect(domain.code).toBe('TIMEOUT');
      expect(domain.message).toBe('provider stopped making progress within the inactivity deadline');
      // Partial deltas may have arrived, but no stop event: never a success.
      expect(events).toEqual([{ type: 'text_delta', text: 'partial' }]);
      await waitFor(() => server.closedConnections() >= 1);
    } finally {
      await server.close();
    }
  });

  it('classifies a user cancellation during streaming as CANCELLED (not TIMEOUT)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(deltaChunk('partial'));
      // Silence after the first event; the caller cancels instead.
    });
    try {
      const controller = new AbortController();
      const provider = new OpenAICompatibleProvider({
        baseUrl: server.baseUrl,
        timeouts: { connectMs: 5_000, firstByteMs: 5_000, idleMs: 30_000 },
      });
      const pending = collectStream(provider, baseRequest, controller.signal);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      controller.abort();
      const { error } = await pending;
      const domain = asDomainError(error);
      expect(domain.code).toBe('CANCELLED');
      expect(domain.retryable).toBe(false);
      await waitFor(() => server.closedConnections() >= 1);
    } finally {
      await server.close();
    }
  });
});

const terminalCases = [
  [OpenAICompatibleProvider, 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'],
  [OpenAIProvider, 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'],
  [AnthropicProvider, 'data: {"type":"message_start","message":{}}\n\ndata: {"type":"message_stop"}\n\n'],
] as const;

describe('A.2 terminal and progress over real fetch', () => {
  it.each(terminalCases)('completes a terminal stream even when the server leaves the socket open (%s)', async (Provider, terminal) => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.write(terminal);
    });
    try {
      const provider = new Provider({ baseUrl: server.baseUrl, timeouts: { firstByteMs: 500 } });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      expect(error).toBeNull();
      expect(events.some((event) => event.type === 'stop')).toBe(true);
      await waitFor(() => server.closedConnections() > 0);
    } finally {
      await server.close();
    }
  });

  it.each(terminalCases)('unrecognized ticks do not extend the prefill deadline (%s)', async (Provider) => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, sseHeaders());
      res.flushHeaders();
      const ticks = setInterval(() => res.write('data: {"type":"ping"}\n\n'), 5);
      res.on('close', () => clearInterval(ticks));
    });
    try {
      const provider = new Provider({ baseUrl: server.baseUrl, timeouts: { firstByteMs: 100 } });
      const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
      expect(asDomainError(error).code).toBe('TIMEOUT');
      expect(events).toEqual([]);
      await waitFor(() => server.closedConnections() > 0);
    } finally {
      await server.close();
    }
  });
});

it('bounds the accumulated output even when each SSE frame is small enough', async () => {
  const frame = deltaChunk('a'.repeat(5));
  const server = await startServer((_req, res) => {
    res.writeHead(200, sseHeaders());
    res.end(frame.repeat(17));
  });
  try {
    const provider = new OpenAICompatibleProvider({ baseUrl: server.baseUrl, maxOutputChars: 80 });
    const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
    expect(asDomainError(error).message).toBe('Generated output exceeds the size limit');
    expect(events).toHaveLength(16);
  } finally {
    await server.close();
  }
});

it.each(terminalCases)('does not publish raw transport exceptions from probes (%s)', async (Provider) => {
  const provider = new Provider({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async () => {
      throw new DomainError('CONNECTIVITY', SENSITIVE_MARKER, { details: { marker: SENSITIVE_MARKER } });
    },
  });
  const result = await provider.healthCheck(new AbortController().signal);
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain(SENSITIVE_MARKER);
});

it('rejects an invalid terminal event in Responses', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, sseHeaders());
    res.end('data: {"type":"response.completed","response":{"status":"in_progress"}}\n\n');
  });
  try {
    const provider = new OpenAIProvider({ baseUrl: server.baseUrl });
    const { events, error } = await collectStream(provider, baseRequest, new AbortController().signal);
    expect(asDomainError(error).code).toBe('PROVIDER_UNAVAILABLE');
    expect(events).toEqual([]);
  } finally {
    await server.close();
  }
});
