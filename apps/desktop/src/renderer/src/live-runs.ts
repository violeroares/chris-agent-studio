import {
  runCompletedPayloadSchema,
  runCreatedPayloadSchema,
  runDeltaPayloadSchema,
  runFailedPayloadSchema,
  runStatePayloadSchema,
  type ModelRef,
} from '@cas/protocol';

/**
 * Live-run cache across thread navigation (R1-UX.1 audit, R1-UX1-D9):
 * ChatView remounts on every thread switch, so the partial text of a run
 * still streaming is kept here at App level and adopted by ChatView on
 * mount. Pure reducer over the Map: invalid payloads are ignored, terminal
 * events evict the entry and deltas never resurrect an unknown run.
 */
export interface LiveRunState {
  readonly runId: string;
  readonly threadId: string;
  readonly ref: ModelRef | null;
  text: string;
  reasoning: string;
}

export type LiveRunTopic = 'run.created' | 'run.state' | 'run.delta' | 'run.completed' | 'run.failed';

export function applyLiveRunEvent(
  live: Map<string, LiveRunState>,
  topic: LiveRunTopic,
  raw: unknown,
): void {
  if (topic === 'run.created') {
    const parsed = runCreatedPayloadSchema.safeParse(raw);
    if (parsed.success) {
      live.set(parsed.data.threadId, {
        runId: parsed.data.runId,
        threadId: parsed.data.threadId,
        ref: parsed.data.modelRef,
        text: '',
        reasoning: '',
      });
    }
    return;
  }
  if (topic === 'run.state') {
    const parsed = runStatePayloadSchema.safeParse(raw);
    if (parsed.success && parsed.data.status === 'streaming' && parsed.data.modelRef !== undefined) {
      const { threadId, runId, modelRef } = parsed.data;
      if (live.get(threadId)?.runId !== runId) {
        live.set(threadId, { runId, threadId, ref: modelRef, text: '', reasoning: '' });
      }
    }
    return;
  }
  if (topic === 'run.delta') {
    const parsed = runDeltaPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const current = live.get(parsed.data.threadId);
    if (current === undefined || current.runId !== parsed.data.runId) {
      return;
    }
    const part = parsed.data.part;
    current[part] = appendLiveDelta(current[part], parsed.data.text, parsed.data.offset);
    return;
  }
  const parsed =
    topic === 'run.completed'
      ? runCompletedPayloadSchema.safeParse(raw)
      : runFailedPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return;
  }
  const current = live.get(parsed.data.threadId);
  if (current !== undefined && current.runId === parsed.data.runId) {
    live.delete(parsed.data.threadId);
  }
}
/** Apply a delta once when it overlaps content already restored by a snapshot. */
export function appendLiveDelta(current: string, text: string, offset = current.length): string {
  if (offset > current.length) {
    return current;
  }
  return current + text.slice(current.length - offset);
}
