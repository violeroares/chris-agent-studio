import { describe, expect, it } from 'vitest';
import { newEntityId } from '@cas/protocol';
import { applyLiveRunEvent, liveRunMembershipDelta, type LiveRunState } from './live-runs';

const THREAD_ID = newEntityId('thr');
const RUN_ID = newEntityId('run');
const OTHER_RUN_ID = newEntityId('run');

function createdPayload(): Record<string, unknown> {
  return {
    runId: RUN_ID,
    threadId: THREAD_ID,
    modelRef: { providerId: newEntityId('prv'), modelId: 'qwen4' },
    placement: {
      runtime: { location: 'local' },
      inference: {
        kind: 'model',
        location: 'local-engine',
        providerId: newEntityId('prv'),
        modelId: 'qwen4',
      },
    },
    at: '2026-12-10T12:00:00.000Z',
  };
}

describe('applyLiveRunEvent (R1-UX1-D9)', () => {
  it('tracks a created run and accumulates deltas per part', () => {
    const live = new Map<string, LiveRunState>();
    applyLiveRunEvent(live, 'run.created', createdPayload());
    expect(live.get(THREAD_ID)?.text).toBe('');
    applyLiveRunEvent(live, 'run.delta', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'par',
    });
    applyLiveRunEvent(live, 'run.delta', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      part: 'reasoning',
      text: 'pen',
    });
    applyLiveRunEvent(live, 'run.delta', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'cial',
    });
    expect(live.get(THREAD_ID)?.text).toBe('parcial');
    expect(live.get(THREAD_ID)?.reasoning).toBe('pen');
  });

  it('goes back to the offsets of a retried inference', () => {
    const live = new Map<string, LiveRunState>();
    applyLiveRunEvent(live, 'run.created', createdPayload());
    const delta = (text: string, offset: number) =>
      applyLiveRunEvent(live, 'run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', offset, text });
    delta('kept ', 0);
    delta('broken', 5);
    applyLiveRunEvent(live, 'run.retrying', {
      runId: RUN_ID, threadId: THREAD_ID, attempt: 1, maxRetries: 3, delayMs: 2000, code: 'CONNECTIVITY',
      textOffset: 5, reasoningOffset: 0, at: new Date(0).toISOString(),
    });
    expect(live.get(THREAD_ID)?.text).toBe('kept ');
    delta('whole', 5);
    expect(live.get(THREAD_ID)?.text).toBe('kept whole');
  });

  it('evicts on terminal events and never resurrects from late deltas', () => {
    const live = new Map<string, LiveRunState>();
    applyLiveRunEvent(live, 'run.created', createdPayload());
    applyLiveRunEvent(live, 'run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'cancelled',
      assistantMessageId: null,
      usage: null,
      durationMs: 5,
    });
    expect(live.size).toBe(0);
    applyLiveRunEvent(live, 'run.delta', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'late',
    });
    expect(live.size).toBe(0);
  });

  it('ignores foreign runs and invalid payloads', () => {
    const live = new Map<string, LiveRunState>();
    applyLiveRunEvent(live, 'run.created', createdPayload());
    applyLiveRunEvent(live, 'run.delta', {
      runId: OTHER_RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'x',
    });
    expect(live.get(THREAD_ID)?.text).toBe('');
    applyLiveRunEvent(live, 'run.failed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      error: { code: 'TIMEOUT', message: 'm', retryable: true },
    });
    expect(live.size).toBe(0);
    applyLiveRunEvent(live, 'run.created', { nonsense: true });
    expect(live.size).toBe(0);
  });
});

describe('liveRunMembershipDelta (B.3)', () => {
  it('marks membership on created and removes it on terminal events', () => {
    expect(liveRunMembershipDelta('run.created', createdPayload())).toEqual({
      threadId: THREAD_ID,
      live: true,
    });
    expect(
      liveRunMembershipDelta('run.completed', {
        runId: RUN_ID,
        threadId: THREAD_ID,
        status: 'completed',
        assistantMessageId: newEntityId('msg'),
        usage: null,
        durationMs: 5,
      }),
    ).toEqual({ threadId: THREAD_ID, live: false });
    expect(
      liveRunMembershipDelta('run.failed', {
        runId: RUN_ID,
        threadId: THREAD_ID,
        error: { code: 'TIMEOUT', message: 'm', retryable: true },
      }),
    ).toEqual({ threadId: THREAD_ID, live: false });
  });

  it('only adopts streaming states carrying a model ref', () => {
    const statePayload = (status: string, withRef: boolean): Record<string, unknown> => ({
      runId: RUN_ID,
      threadId: THREAD_ID,
      status,
      ...(withRef ? { modelRef: { providerId: newEntityId('prv'), modelId: 'qwen4' } } : {}),
      at: '2026-12-10T12:00:00.000Z',
    });
    expect(liveRunMembershipDelta('run.state', statePayload('streaming', true))).toEqual({
      threadId: THREAD_ID,
      live: true,
    });
    expect(liveRunMembershipDelta('run.state', statePayload('streaming', false))).toBeNull();
    expect(liveRunMembershipDelta('run.state', statePayload('completed', false))).toBeNull();
  });

  it('ignores deltas and invalid payloads', () => {
    expect(
      liveRunMembershipDelta('run.delta', {
        runId: RUN_ID,
        threadId: THREAD_ID,
        part: 'text',
        text: 'x',
      }),
    ).toBeNull();
    expect(liveRunMembershipDelta('run.created', { runId: RUN_ID })).toBeNull();
    expect(liveRunMembershipDelta('run.completed', {})).toBeNull();
  });
});
describe('live runs and recoverable stops (R3.1)', () => {
  it('drops the run when it is interrupted', () => {
    const live = new Map<string, LiveRunState>();
    applyLiveRunEvent(live, 'run.created', createdPayload());
    const interrupted = { runId: RUN_ID, threadId: THREAD_ID, status: 'interrupted', at: '2026-12-10T12:00:00.000Z' };
    applyLiveRunEvent(live, 'run.state', interrupted);
    expect(live.size).toBe(0);
    expect(liveRunMembershipDelta('run.state', interrupted)).toEqual({ threadId: THREAD_ID, live: false });
  });
});
