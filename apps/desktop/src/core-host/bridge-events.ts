import { runDeltaPayloadSchema, type EventEnvelope } from '@cas/protocol';

/** Keep stream chunks ordered while reducing cross-process messages. */
export function createBridgeEventSender(post: (envelope: EventEnvelope) => void) {
  let pending: EventEnvelope | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const next = pending;
    pending = undefined;
    if (next) post(next);
  };
  return (envelope: EventEnvelope) => {
    const delta = envelope.event === 'run.delta' ? runDeltaPayloadSchema.safeParse(envelope.payload) : null;
    if (!delta?.success || delta.data.settled || delta.data.offset === undefined) {
      flush();
      post(envelope);
      return;
    }
    const previous = pending && runDeltaPayloadSchema.safeParse(pending.payload);
    if (previous?.success && !delta.data.boundary && previous.data.runId === delta.data.runId &&
        previous.data.threadId === delta.data.threadId && previous.data.part === delta.data.part &&
        previous.data.offset! + previous.data.text.length === delta.data.offset &&
        previous.data.text.length + delta.data.text.length <= 8192) {
      pending = { ...envelope, payload: { ...previous.data, text: previous.data.text + delta.data.text } };
      return;
    }
    flush();
    pending = envelope;
    timer = setTimeout(flush, 16);
  };
}

/** Attach the bridge listener before initialization, preserving early requests. */
export function afterBridgeReady(ready: Promise<void>, receive: (data: unknown) => void) {
  return (data: unknown) => { void ready.then(() => receive(data), () => undefined); };
}
