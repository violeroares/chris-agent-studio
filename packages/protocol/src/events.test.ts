import { describe, expect, it } from 'vitest';
import { eventPayloadSchemas, eventTopicSchema, EVENT_TOPICS } from './events';
import { newEntityId } from './ids';

const threadId = newEntityId('thr');
const runId = newEntityId('run');
const messageId = newEntityId('msg');

describe('event topic contracts', () => {
  it('lists the R1 topics', () => {
    expect(EVENT_TOPICS).toContain('run.created');
    expect(EVENT_TOPICS).toContain('run.state');
    expect(EVENT_TOPICS).toContain('run.delta');
    expect(EVENT_TOPICS).toContain('run.usage');
    expect(EVENT_TOPICS).toContain('run.completed');
    expect(EVENT_TOPICS).toContain('run.failed');
    expect(EVENT_TOPICS).toContain('thread.updated');
    expect(eventTopicSchema.safeParse('run.nope').success).toBe(false);
  });

  it('validates run.created payload', () => {
    const payload = {
      runId,
      threadId,
      modelRef: { providerId: newEntityId('prv'), modelId: 'qwen4' },
      placement: {
        runtime: { location: 'local' },
        inference: { kind: 'model', location: 'local-engine', providerId: newEntityId('prv'), modelId: 'qwen4' },
      },
      at: '2026-12-10T12:00:00.000Z',
    };
    expect(eventPayloadSchemas['run.created'].safeParse(payload).success).toBe(true);
    expect(eventPayloadSchemas['run.created'].safeParse({ ...payload, runId: 'bad' }).success).toBe(false);
  });

  it('validates run.state, run.delta, run.usage, run.completed and run.failed', () => {
    expect(
      eventPayloadSchemas['run.state'].safeParse({ runId, threadId, status: 'streaming', at: '2026-12-10T12:00:00.000Z' }).success,
    ).toBe(true);
    expect(eventPayloadSchemas['run.delta'].safeParse({ runId, threadId, part: 'text', text: 'hi' }).success).toBe(true);
    expect(eventPayloadSchemas['run.delta'].safeParse({ runId, threadId, part: 'nope', text: 'hi' }).success).toBe(false);
    expect(
      eventPayloadSchemas['run.usage'].safeParse({ runId, usage: { inputTokens: 3, outputTokens: 2, cachedInputTokens: null, exact: true, estimatedInputTokens: null } }).success,
    ).toBe(true);
    expect(
      eventPayloadSchemas['run.completed'].safeParse({ runId, threadId, status: 'completed', assistantMessageId: messageId, usage: null, durationMs: 12 }).success,
    ).toBe(true);
    expect(
      eventPayloadSchemas['run.failed'].safeParse({ runId, threadId, error: { code: 'CONNECTIVITY', message: 'e', retryable: true } }).success,
    ).toBe(true);
    expect(
      eventPayloadSchemas['run.failed'].safeParse({ runId, threadId, error: { code: 'E_TRANSPORT', message: 'e', retryable: true } }).success,
    ).toBe(false);
  });

  it('validates thread.updated payload', () => {
    expect(eventPayloadSchemas['thread.updated'].safeParse({ threadId, reason: 'renamed', title: 't' }).success).toBe(true);
    expect(eventPayloadSchemas['thread.updated'].safeParse({ threadId, reason: 'nope' }).success).toBe(false);
  });
});