import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import type { ModelEvent, ModelRequest } from '@cas/protocol';
import { defineModelProviderContract } from './contract';
import { FakeProvider } from './fake-provider';

defineModelProviderContract([
  {
    name: 'FakeProvider',
    create: () => new FakeProvider(),
  },
]);

const request: ModelRequest = {
  model: 'fake-model',
  messages: [
    { role: 'system', parts: [{ type: 'text', text: 'sys' }] },
    { role: 'user', parts: [{ type: 'text', text: 'hola mundo' }] },
  ],
};

async function collect(events: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const collected: ModelEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

function textOf(events: readonly ModelEvent[]): string {
  return events
    .filter((event) => event.type === 'text_delta')
    .map((event) => (event.type === 'text_delta' ? event.text : ''))
    .join('');
}

describe('FakeProvider (SimulatedAdapter parity)', () => {
  it('records calls and tracks active/peak concurrency', async () => {
    const fake = new FakeProvider({ latencyMs: 10 });
    const controller = new AbortController();
    const [first, second] = await Promise.all([
      collect(fake.stream(request, controller.signal)),
      collect(fake.stream(request, controller.signal)),
    ]);
    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);
    expect(fake.peakConcurrency).toBe(2);
    expect(fake.activeCalls).toBe(0);
    expect(fake.calls.length).toBe(2);
    expect(fake.calls[0]?.callIndex).toBe(0);
    expect(fake.calls[1]?.callIndex).toBe(1);
    expect(fake.calls[0]?.model).toBe('fake-model');
    expect(fake.calls[0]?.prompt).toBe('hola mundo');
    expect(fake.calls[0]?.finishedAt).not.toBeNull();
    expect(fake.calls[0]?.startedAt).toBeLessThanOrEqual(Date.now());
  });

  it('rejects with CANCELLED when aborted during the wait and releases resources', async () => {
    const fake = new FakeProvider({ latencyMs: 50 });
    const controller = new AbortController();
    const pending = collect(fake.stream(request, controller.signal));
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fake.activeCalls).toBe(0);
    expect(fake.calls[0]?.finishedAt).not.toBeNull();
  });

  it('surfaces failure specs as typed DomainError and still releases resources', async () => {
    const failure = new DomainError('RATE_LIMITED', 'slow down', { retryAfterMs: 100 });
    const fake = new FakeProvider({ failureFor: () => failure });
    await expect(collect(fake.stream(request, new AbortController().signal))).rejects.toBe(failure);
    expect(fake.activeCalls).toBe(0);
    expect(fake.calls[0]?.finishedAt).not.toBeNull();
  });

  it('chunks responses into fragmented text deltas ending with stop', async () => {
    const fake = new FakeProvider({ chunkSize: 4, responseFor: () => '0123456789' });
    const events = await collect(fake.stream(request, new AbortController().signal));
    expect(textOf(events)).toBe('0123456789');
    expect(events.filter((event) => event.type === 'text_delta').length).toBe(3);
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('emits reasoning before text and usage before stop when configured', async () => {
    const fake = new FakeProvider({
      reasoningFor: () => 'thinking',
      usageFor: () => ({ inputTokens: 7, outputTokens: 3 }),
      responseFor: () => 'done',
    });
    const events = await collect(fake.stream(request, new AbortController().signal));
    expect(events[0]).toEqual({ type: 'reasoning_delta', text: 'thinking' });
    expect(events).toContainEqual({ type: 'usage', inputTokens: 7, outputTokens: 3, exact: true });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'end_turn' });
  });

  it('uses the core-parity default reply format', async () => {
    const fake = new FakeProvider({ id: 'sim' });
    const events = await collect(fake.stream(request, new AbortController().signal));
    expect(textOf(events)).toBe('[sim] reply to: hola mundo');
  });

  it('exposes countTokens only when tokenCountFn is provided', async () => {
    const without = new FakeProvider();
    expect(without.countTokens).toBeUndefined();
    const withFn = new FakeProvider({ tokenCountFn: (text) => text.length });
    const count = await withFn.countTokens?.(request, new AbortController().signal);
    expect(count).toEqual({ tokens: 'sys\nhola mundo'.length, exact: true, method: 'fake' });
  });

  it('listModels and healthCheck honor cancellation', async () => {
    const fake = new FakeProvider();
    const controller = new AbortController();
    controller.abort();
    await expect(fake.listModels(controller.signal)).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(fake.healthCheck(controller.signal)).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('reset clears recorded state', async () => {
    const fake = new FakeProvider();
    await collect(fake.stream(request, new AbortController().signal));
    fake.reset();
    expect(fake.calls.length).toBe(0);
    expect(fake.activeCalls).toBe(0);
    expect(fake.peakConcurrency).toBe(0);
  });
});