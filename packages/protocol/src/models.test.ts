import { describe, expect, it } from 'vitest';
import {
  isAbortError,
  isAborted,
  messageText,
  modelEventSchema,
  modelRequestSchema,
  type ModelProvider,
} from './models';

describe('model provider contracts', () => {
  it('accepts a valid ModelRequest', () => {
    const request = modelRequestSchema.parse({
      model: 'qwen4',
      messages: [
        { role: 'system', parts: [{ type: 'text', text: 's' }] },
        { role: 'user', parts: [{ type: 'text', text: 'hola' }] },
      ],
      maxOutputTokens: 1024,
    });
    expect(request.model).toBe('qwen4');
    expect(request.messages?.length).toBe(2);
  });

  it('rejects requests without messages or with negative limits', () => {
    expect(modelRequestSchema.safeParse({ model: 'm', messages: [] }).success).toBe(false);
    expect(modelRequestSchema.safeParse({ model: 'm', messages: [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }], maxOutputTokens: 0 }).success).toBe(false);
    expect(modelRequestSchema.safeParse({ model: '', messages: [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }] }).success).toBe(false);
  });

  it('parses every ModelEvent variant', () => {
    expect(modelEventSchema.parse({ type: 'text_delta', text: 'a' }).type).toBe('text_delta');
    expect(modelEventSchema.parse({ type: 'reasoning_delta', text: 'r' }).type).toBe('reasoning_delta');
    const usage = modelEventSchema.parse({ type: 'usage', inputTokens: 10, outputTokens: 5, exact: true });
    expect(usage.type).toBe('usage');
    expect(modelEventSchema.parse({ type: 'stop', reason: 'end_turn' }).type).toBe('stop');
    expect(modelEventSchema.safeParse({ type: 'tool_call', callId: 'x' }).success).toBe(false);
    expect(modelEventSchema.safeParse({ type: 'nope' }).success).toBe(false);
  });

  it('extracts message text', () => {
    expect(messageText({ role: 'user', parts: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] })).toBe('ab');
  });

  it('keeps the ported abort helpers', () => {
    const controller = new AbortController();
    expect(isAborted(controller.signal)).toBe(false);
    controller.abort();
    expect(isAborted(controller.signal)).toBe(true);
    expect(isAborted()).toBe(false);
    const abortError = new Error('x');
    abortError.name = 'AbortError';
    const cancelError = new Error('x');
    cancelError.name = 'CancellationError';
    expect(isAbortError(abortError)).toBe(true);
    expect(isAbortError(cancelError)).toBe(true);
    expect(isAbortError(new Error('x'))).toBe(false);
    expect(isAbortError('x')).toBe(false);
  });

  it('ModelProvider interface is structurally usable by a fake', async () => {
    const provider: ModelProvider = {
      id: 'fake',
      kind: 'openai-compatible',
      location: 'local',
      async listModels() {
        return [{ id: 'm1', displayName: 'M1', contextWindow: null, maxOutputTokens: null, capabilities: [], source: 'catalog' }];
      },
      async *stream() {
        yield { type: 'text_delta', text: 'hi' };
        yield { type: 'stop', reason: 'end_turn' };
      },
      async healthCheck() {
        return { ok: true };
      },
    };
    const controller = new AbortController();
    expect((await provider.listModels(controller.signal))[0]?.id).toBe('m1');
    const events = [];
    for await (const event of provider.stream({ model: 'm', messages: [] }, controller.signal)) {
      events.push(event);
    }
    expect(events.length).toBe(2);
    expect((await provider.healthCheck(controller.signal)).ok).toBe(true);
  });
});