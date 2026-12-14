import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import { RunEventTranslator, type RunTranslatorContext } from './event-mapper';

type Emitted = { topic: string; payload: Record<string, unknown> };

function makeContext(
  overrides: Partial<RunTranslatorContext> = {},
): RunTranslatorContext & { emitted: Emitted[] } {
  const emitted: Emitted[] = [];
  return {
    emitted,
    runId: 'run_1',
    compactionId: () => 'cmp_real',
    threadId: 'thr_1',
    emit(topic, payload) {
      emitted.push({ topic, payload: payload as Record<string, unknown> });
    },
    now: () => '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// Minimal fakes of the Pi event shapes the translator reads.
const ev = {
  messageStart: (message: unknown = { role: 'assistant' }): AgentSessionEvent =>
    ({ type: 'message_start', message }) as unknown as AgentSessionEvent,
  textDelta: (delta: string): AgentSessionEvent =>
    ({
      type: 'message_update',
      message: {},
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta, partial: {} },
    }) as unknown as AgentSessionEvent,
  thinkingDelta: (delta: string): AgentSessionEvent =>
    ({
      type: 'message_update',
      message: {},
      assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta, partial: {} },
    }) as unknown as AgentSessionEvent,
  messageEnd: (usage?: Record<string, number>): AgentSessionEvent =>
    ({
      type: 'message_end',
      message: usage === undefined ? {} : { role: 'assistant', usage },
    }) as unknown as AgentSessionEvent,
  compactionStart: (): AgentSessionEvent =>
    ({ type: 'compaction_start', reason: 'manual' }) as unknown as AgentSessionEvent,
  compactionEnd: (opts: {
    result?: Record<string, unknown>;
    aborted?: boolean;
    errorMessage?: string;
  }): AgentSessionEvent =>
    ({
      type: 'compaction_end',
      reason: 'manual',
      result: opts.result,
      aborted: opts.aborted ?? false,
      willRetry: false,
      ...(opts.errorMessage === undefined ? {} : { errorMessage: opts.errorMessage }),
    }) as unknown as AgentSessionEvent,
  autoRetryStart: (attempt: number, maxAttempts: number, delayMs: number): AgentSessionEvent =>
    ({
      type: 'auto_retry_start',
      attempt,
      maxAttempts,
      delayMs,
      errorMessage: 'boom',
    }) as unknown as AgentSessionEvent,
};

describe('RunEventTranslator deltas', () => {
  it('emits text deltas as run.delta (text)', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.textDelta('hello'));
    t.handle(ev.textDelta(' world'));
    expect(ctx.emitted).toEqual([
      { topic: 'run.delta', payload: { runId: 'run_1', threadId: 'thr_1', part: 'text', offset: 0, text: 'hello', boundary: { part: 'text', offset: 0, textOffset: 0, at: '2026-01-01T00:00:00.000Z' } } },
      { topic: 'run.delta', payload: { runId: 'run_1', threadId: 'thr_1', part: 'text', offset: 5, text: ' world' } },
    ]);
  });

  it('emits thinking deltas as run.delta (reasoning)', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.thinkingDelta('hmm'));
    expect(ctx.emitted[0]).toEqual({
      topic: 'run.delta',
      payload: { runId: 'run_1', threadId: 'thr_1', part: 'reasoning', offset: 0, text: 'hmm', boundary: { part: 'reasoning', offset: 0, textOffset: 0, at: '2026-01-01T00:00:00.000Z' } },
    });
  });
});

describe('RunEventTranslator usage', () => {
  it('emits cumulative run.usage from assistant message_end, marked exact', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.messageEnd({ input: 10, output: 5, cacheRead: 2, cacheWrite: 1 }));
    expect(ctx.emitted[0]?.topic).toBe('run.usage');
    expect(ctx.emitted[0]?.payload).toEqual({
      runId: 'run_1',
      usage: {
        inputTokens: 13,
        outputTokens: 5,
        cachedInputTokens: 2,
        exact: true,
        estimatedInputTokens: null,
        complete: true,
        cacheCreationInputTokens: 1,
      },
    });
  });

  it('accumulates across inferences and reports inferenceCount', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.messageEnd({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }));
    t.handle(ev.messageEnd({ input: 20, output: 7, cacheRead: 0, cacheWrite: 0 }));
    const last = ctx.emitted[1]?.payload as { usage: Record<string, unknown> };
    expect(last.usage['inputTokens']).toBe(30);
    expect(last.usage['outputTokens']).toBe(12);
    expect(last.usage['inferenceCount']).toBe(2);
  });

  it('ignores a message_end without usage', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.messageEnd());
    expect(ctx.emitted).toEqual([]);
  });
});

describe('RunEventTranslator compaction', () => {
  it('maps compaction_start to a started state', () => {
    const ctx = makeContext();
    new RunEventTranslator(ctx).handle(ev.compactionStart());
    expect(ctx.emitted).toEqual([
      { topic: 'compaction.state', payload: { threadId: 'thr_1', status: 'started' } },
    ]);
  });

  it('maps a successful compaction to finished + created', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.compactionEnd({ result: { tokensBefore: 1000, estimatedTokensAfter: 300 } }));
    expect(ctx.emitted).toEqual([
      { topic: 'compaction.state', payload: { threadId: 'thr_1', status: 'finished' } },
      {
        topic: 'compaction.created',
        payload: { compactionId: 'cmp_real', threadId: 'thr_1', tokensBefore: 1000, tokensAfter: 300 },
      },
    ]);
  });

  it('falls back to tokensBefore when no estimate is present', () => {
    const ctx = makeContext();
    new RunEventTranslator(ctx).handle(ev.compactionEnd({ result: { tokensBefore: 500 } }));
    const created = ctx.emitted[1]?.payload as { tokensAfter: number };
    expect(created.tokensAfter).toBe(500);
  });

  it('maps an aborted or errored compaction to failed', () => {
    const ctxA = makeContext();
    new RunEventTranslator(ctxA).handle(ev.compactionEnd({ aborted: true }));
    expect(ctxA.emitted[0]?.payload).toEqual({ threadId: 'thr_1', status: 'failed' });
    const ctxB = makeContext();
    new RunEventTranslator(ctxB).handle(ev.compactionEnd({ errorMessage: 'nope' }));
    expect(ctxB.emitted[0]?.payload).toEqual({ threadId: 'thr_1', status: 'failed' });
  });
});

describe('RunEventTranslator retries', () => {
  it('reports the streamed offsets and resets the segment on auto_retry_start', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle(ev.textDelta('12345'));
    t.handle(ev.thinkingDelta('hh'));
    t.handle(ev.messageStart());
    t.handle(ev.textDelta('failed attempt'));
    const before = ctx.emitted.length;
    t.handle(ev.autoRetryStart(2, 5, 1500));
    const retry = ctx.emitted[before] as { topic: string; payload: Record<string, unknown> };
    expect(retry.topic).toBe('run.retrying');
    expect(retry.payload).toEqual({
      runId: 'run_1',
      threadId: 'thr_1',
      providerAsked: false,
      attempt: 2,
      maxRetries: 5,
      delayMs: 1500,
      code: 'AUTO_RETRY',
      textOffset: 5,
      reasoningOffset: 2,
      at: '2026-01-01T00:00:00.000Z',
    });
    // A retry rolls back the current attempt but preserves prior messages.
    t.handle(ev.textDelta('x'));
    const nextDelta = ctx.emitted[ctx.emitted.length - 1] as { payload: Record<string, unknown> };
    expect(nextDelta.payload['text']).toBe('x');
    expect(nextDelta.payload['offset']).toBe(5);
    expect(t.boundaries.map(({offset,textOffset}) => [offset,textOffset])).toEqual([[0,0],[0,5],[5,5]]);
  });
});

describe('RunEventTranslator ignores unrelated events', () => {
  it('emits nothing for events it does not map', () => {
    const ctx = makeContext();
    const t = new RunEventTranslator(ctx);
    t.handle({ type: 'agent_start' } as unknown as AgentSessionEvent);
    t.handle({ type: 'turn_start' } as unknown as AgentSessionEvent);
    t.handle({ type: 'queue_update', steering: [], followUp: [] } as unknown as AgentSessionEvent);
    expect(ctx.emitted).toEqual([]);
    void vi;
  });
});

it('does not claim missing usage or discard cumulative cache counts', () => {
  const translator = new RunEventTranslator(makeContext());
  translator.handle(ev.messageEnd({ input: 0, output: 0 }));
  expect(translator.usage).toBeNull();
  translator.handle(ev.messageEnd({ input: 6, output: 1, cacheWrite: 4 }));
  translator.handle(ev.messageEnd({ input: 1, output: 1, cacheWrite: 0 }));
  expect(translator.usage).toMatchObject({ exact: false, complete: false, cacheCreationInputTokens: 4 });
});
