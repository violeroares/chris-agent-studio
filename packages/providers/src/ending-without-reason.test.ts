import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelProvider, ModelRequest } from '@cas/protocol';
import type { ByteStream, ProviderFetch } from './http';
import { AnthropicProvider } from './anthropic.fixture';
import { OpenAICompatibleProvider } from './openai-compatible.fixture';

/**
 * R3.1 PV-26, an accepted compatibility: a reply that ends properly by the provider contract but
 * does not say why is taken as finished. One that does not end properly is an error. A proper end
 * does not prove that a faulty server reported truthfully.
 */

const request: ModelRequest = { model: 'm', messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] };

function answering(type: string, chunks: readonly string[], json: unknown = {}): ProviderFetch {
  const encoder = new TextEncoder();
  const body: ByteStream = {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield encoder.encode(chunk);
    },
  };
  return async () => ({ ok: true, status: 200, statusText: 'OK', headers: { 'content-type': type }, json: async () => json, text: async () => '', body });
}

async function events(provider: ModelProvider): Promise<ModelEvent[]> {
  const out: ModelEvent[] = [];
  for await (const event of provider.stream(request, new AbortController().signal)) out.push(event);
  return out;
}

const openai = (fetchImpl: ProviderFetch) => new OpenAICompatibleProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
const anthropic = (fetchImpl: ProviderFetch) => new AnthropicProvider({ baseUrl: 'https://fake.local/v1', fetchImpl });
const stops = (all: ModelEvent[]) => all.filter((event) => event.type === 'stop' || event.type === 'tool_call');

const data = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;
const DONE = 'data: [DONE]\n\n';
const callDelta = data({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 't', arguments: '{}' } }] } }] });
const evt = (type: string, value: object = {}): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`;
const toolBlock = [
  evt('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'c1', name: 't', input: {} } }),
  evt('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }),
  evt('content_block_stop', { index: 0 }),
];

describe('a reply that ends without a reason', () => {
  it('is finished for OpenAI-compatible closing with [DONE], tool calls included', async () => {
    const all = await events(openai(answering('text/event-stream', [callDelta, DONE])));
    expect(stops(all)).toEqual([
      { type: 'tool_call', id: 'c1', name: 't', arguments: '{}' },
      { type: 'stop', reason: 'tool_use' },
    ]);
  });

  it('is an error for OpenAI-compatible without [DONE]', async () => {
    await expect(events(openai(answering('text/event-stream', [callDelta])))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('is finished for a complete OpenAI-compatible body', async () => {
    const all = await events(openai(answering('application/json', [], { choices: [{ message: { content: 'hello' } }] })));
    expect(stops(all)).toEqual([{ type: 'stop', reason: 'end_turn' }]);
  });

  it('is finished for Anthropic closing with message_stop', async () => {
    const all = await events(anthropic(answering('text/event-stream', [evt('message_start', { message: {} }), ...toolBlock, evt('message_stop')])));
    expect(stops(all)).toEqual([
      { type: 'tool_call', id: 'c1', name: 't', arguments: '{}' },
      { type: 'stop', reason: 'end_turn' },
    ]);
  });

  it('is an error for Anthropic without message_stop', async () => {
    await expect(events(anthropic(answering('text/event-stream', toolBlock)))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('is not accepted from Anthropic as a complete body, as before', async () => {
    await expect(events(anthropic(answering('application/json', [], { type: 'message', content: [{ type: 'text', text: 'hello' }] })))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
  });
});
