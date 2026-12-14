import {
  runCompletedPayloadSchema,
  runCreatedPayloadSchema,
  runDeltaPayloadSchema,
  runFailedPayloadSchema,
  runRetryingPayloadSchema,
  runStatePayloadSchema,
  type ModelRef,
  type ReplyBoundary,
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
  boundaries?: ReplyBoundary[] | undefined;
}

export type LiveRunTopic = 'run.created' | 'run.state' | 'run.delta' | 'run.retrying' | 'run.completed' | 'run.failed';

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
    if (parsed.success && parsed.data.status === 'interrupted') {
      if (live.get(parsed.data.threadId)?.runId === parsed.data.runId) live.delete(parsed.data.threadId);
      return;
    }
    if (parsed.success && parsed.data.status === 'streaming' && parsed.data.modelRef !== undefined) {
      const { threadId, runId, modelRef } = parsed.data;
      if (live.get(threadId)?.runId !== runId) {
        live.set(threadId, { runId, threadId, ref: modelRef, text: '', reasoning: '' });
      }
    }
    return;
  }
  if (topic === 'run.retrying') {
    const parsed = runRetryingPayloadSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const current = live.get(parsed.data.threadId);
    if (current === undefined || current.runId !== parsed.data.runId) {
      return;
    }
    current.text = current.text.slice(0, parsed.data.textOffset);
    current.reasoning = current.reasoning.slice(0, parsed.data.reasoningOffset);
    current.boundaries = keepBoundaries(current.boundaries, current.text.length, current.reasoning.length);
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
    current.boundaries = appendBoundary(current.boundaries, parsed.data.boundary);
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

/**
 * Membership transitions derived from one live-run event (B.3): the App
 * keeps a `Set` of threads with a live run so the adaptive header and the
 * sidebar row can render the «Generando» state without rescanning the cache
 * on every delta. Mirrors the validity rules of `applyLiveRunEvent`:
 * invalid payloads are ignored, deltas never change membership, terminal
 * `run.state` events other than `interrupted` do not evict (`run.completed` and `run.failed` do).
 */
export function liveRunMembershipDelta(
  topic: LiveRunTopic,
  raw: unknown,
): { threadId: string; live: boolean } | null {
  if (topic === 'run.created') {
    const parsed = runCreatedPayloadSchema.safeParse(raw);
    return parsed.success ? { threadId: parsed.data.threadId, live: true } : null;
  }
  if (topic === 'run.state') {
    const parsed = runStatePayloadSchema.safeParse(raw);
    if (parsed.success && parsed.data.status === 'interrupted') {
      return { threadId: parsed.data.threadId, live: false };
    }
    if (parsed.success && parsed.data.status === 'streaming' && parsed.data.modelRef !== undefined) {
      return { threadId: parsed.data.threadId, live: true };
    }
    return null;
  }
  if (topic === 'run.delta') {
    return null;
  }
  const parsed =
    topic === 'run.completed'
      ? runCompletedPayloadSchema.safeParse(raw)
      : runFailedPayloadSchema.safeParse(raw);
  return parsed.success ? { threadId: parsed.data.threadId, live: false } : null;
}

export function appendBoundary(boundaries: ReplyBoundary[] | undefined, boundary: ReplyBoundary | undefined) {
  if (!boundary || boundaries?.some((item) => item.part === boundary.part && item.offset === boundary.offset)) return boundaries;
  return [...(boundaries ?? []), boundary];
}

export function keepBoundaries(boundaries: ReplyBoundary[] | undefined, text: number, reasoning: number) {
  return boundaries?.filter((item) => item.offset < (item.part === 'text' ? text : reasoning));
}
