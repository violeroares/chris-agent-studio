import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import type { ByteStream, ProviderFetch } from './http';
import { AnthropicProvider } from './anthropic.fixture';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';
import { OpenAIProvider } from './openai.fixture';

/** R3: tool calls travel in provider-specific shapes and come back as complete `tool_call` events. */

const encoder = new TextEncoder();
function sse(chunks: readonly string[]): ByteStream {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      for (const chunk of chunks) yield encoder.encode(chunk);
    },
  };
}

function fakeFetch(chunks: readonly string[]): { fetchImpl: ProviderFetch; bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: ProviderFetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/event-stream' },
      json: async () => ({}),
      text: async () => '',
      body: sse(chunks),
    };
  };
  return { fetchImpl, bodies };
}

async function collect(stream: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const out: ModelEvent[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

const request: ModelRequest = {
  model: 'm',
  messages: [
    { role: 'user', parts: [{ type: 'text', text: 'read it' }] },
    {
      role: 'assistant',
      parts: [{ type: 'tool_call', id: 'call_1', name: 'fs__read_file', arguments: '{"path":"a.txt"}' }],
    },
    {
      role: 'tool',
      parts: [{ type: 'tool_result', callId: 'call_1', name: 'fs__read_file', text: 'hello', isError: false }],
    },
  ],
  tools: [{ name: 'fs__read_file', description: 'Read', inputSchema: { type: 'object', properties: {} } }],
};

describe('tool calling: OpenAI-compatible (Chat Completions)', () => {
  it('serializes tools, tool calls and tool results', async () => {
    const { fetchImpl, bodies } = fakeFetch(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n']);
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collect(provider.stream(request, new AbortController().signal));
    const body = bodies[0] as { tools: unknown[]; messages: Record<string, unknown>[] };
    expect(body.tools).toEqual([
      { type: 'function', function: { name: 'fs__read_file', description: 'Read', parameters: { type: 'object', properties: {} } } },
    ]);
    expect(body.messages[1]).toMatchObject({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'fs__read_file', arguments: '{"path":"a.txt"}' } }],
    });
    expect(body.messages[2]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'hello' });
  });

  it('does not send tools when the request has none', async () => {
    const { fetchImpl, bodies } = fakeFetch(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n']);
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await collect(provider.stream({ model: 'm', messages: request.messages.slice(0, 1) }, new AbortController().signal));
    expect(bodies[0]).not.toHaveProperty('tools');
  });

  it('assembles fragmented tool calls and emits them complete before the stop', async () => {
    const { fetchImpl } = fakeFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_9","function":{"name":"fs__read_file","arguments":"{\\"pa"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"a.txt\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collect(provider.stream(request, new AbortController().signal));
    expect(events).toEqual([
      { type: 'tool_call', id: 'call_9', name: 'fs__read_file', arguments: '{"path":"a.txt"}' },
      { type: 'stop', reason: 'tool_use' },
    ]);
  });

  it('keeps the raw arguments even when they are not valid JSON (the host validates)', async () => {
    const { fetchImpl } = fakeFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","function":{"name":"fs__list","arguments":"{broken"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collect(provider.stream(request, new AbortController().signal));
    expect(events[0]).toEqual({ type: 'tool_call', id: 'c', name: 'fs__list', arguments: '{broken' });
  });

  it('rejects a tool call without a name', async () => {
    const { fetchImpl } = fakeFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c","function":{"arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
    const provider = new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    await expect(collect(provider.stream(request, new AbortController().signal))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('tool calling: OpenAI Responses', () => {
  it('serializes function calls and outputs and emits completed calls', async () => {
    const { fetchImpl, bodies } = fakeFetch([
      'data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"call_2","name":"fs__list","arguments":"{}"}}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
      'data: [DONE]\n\n',
    ]);
    const provider = new OpenAIProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collect(provider.stream(request, new AbortController().signal));
    const body = bodies[0] as { tools: unknown[]; input: Record<string, unknown>[] };
    expect(body.tools[0]).toEqual({ type: 'function', name: 'fs__read_file', description: 'Read', parameters: { type: 'object', properties: {} } });
    expect(body.input).toContainEqual({ type: 'function_call', call_id: 'call_1', name: 'fs__read_file', arguments: '{"path":"a.txt"}' });
    expect(body.input).toContainEqual({ type: 'function_call_output', call_id: 'call_1', output: 'hello' });
    expect(events[0]).toEqual({ type: 'tool_call', id: 'call_2', name: 'fs__list', arguments: '{}' });
  });
});

describe('tool calling: Anthropic', () => {
  it('serializes tool_use and tool_result blocks and assembles streamed input', async () => {
    const { fetchImpl, bodies } = fakeFetch([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"fs__read_file"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"a.txt\\"}"}}\n\n',
      'data: {"type":"content_block_stop","index":1}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]);
    const provider = new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
    const events = await collect(provider.stream(request, new AbortController().signal));
    const body = bodies[0] as { tools: unknown[]; messages: { role: string; content: unknown }[] };
    expect(body.tools[0]).toEqual({ name: 'fs__read_file', description: 'Read', input_schema: { type: 'object', properties: {} }, cache_control: { type: 'ephemeral' } });
    expect(body.messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_1', name: 'fs__read_file', input: { path: 'a.txt' } }],
    });
    expect(body.messages[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'hello', is_error: false, cache_control: { type: 'ephemeral' } }],
    });
    expect(events).toContainEqual({ type: 'tool_call', id: 'toolu_1', name: 'fs__read_file', arguments: '{"path":"a.txt"}' });
    expect(events).toContainEqual({ type: 'stop', reason: 'tool_use' });
  });
});
