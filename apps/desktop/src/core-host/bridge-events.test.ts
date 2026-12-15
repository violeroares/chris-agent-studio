import { expect, it, vi } from 'vitest';
import { afterBridgeReady, createBridgeEventSender } from './bridge-events';

it('releases app.info sent before initialization without replaying the request', async () => {
  let ready!: () => void;
  const initialized = new Promise<void>((resolve) => { ready = resolve; });
  const receive = vi.fn();
  const forward = afterBridgeReady(initialized, receive);
  const request = { method: 'app.info' };
  forward(request);
  expect(receive).not.toHaveBeenCalled();
  ready();
  await initialized;
  expect(receive).toHaveBeenCalledExactlyOnceWith(request);
});

it('batches contiguous stream deltas and preserves their order relative to completion', () => {
  const post = vi.fn();
  const send = createBridgeEventSender(post);
  const delta = { runId: 'run_01M9VMP67FZW3PBTTVTPRSSQEA', threadId: 'thr_01M9VMP679R1HYKJJG8M81C1XZ', part: 'text' };
  send({ v: 1, kind: 'event', event: 'run.delta', seq: 1, payload: { ...delta, text: 'first ', offset: 0 } });
  send({ v: 1, kind: 'event', event: 'run.delta', seq: 2, payload: { ...delta, text: 'second', offset: 6 } });
  expect(post).not.toHaveBeenCalled();
  const completed = { v: 1 as const, kind: 'event' as const, event: 'run.completed', payload: {} };
  send(completed);
  expect(post.mock.calls).toEqual([
    [{ v: 1, kind: 'event', event: 'run.delta', seq: 2, payload: { ...delta, text: 'first second', offset: 0 } }],
    [completed],
  ]);
});
