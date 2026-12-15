import { expect, it, vi } from 'vitest';
import { InferenceAdmission } from './inference-admission';

const BASE = 'http://127.0.0.1:8080/v1';
const ALIAS = 'http://localhost:8080/other';
const signal = () => new AbortController().signal;
const empty = () => Promise.resolve(new Response(null));

function heldStream() {
  const cancel = vi.fn();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
      },
      cancel,
    }),
  );
  return { response, controller, cancel };
}

it('holds the backend through body EOF and admits aliases in FIFO order', async () => {
  const admission = new InferenceAdmission();
  const stream = heldStream();
  const response = await admission.request(BASE, signal(), async () => stream.response);
  const order: number[] = [];
  const enqueue = (url: string, id: number) =>
    admission.request(url, signal(), () => {
      order.push(id);
      return empty();
    });
  const first = enqueue(ALIAS, 1);
  const second = enqueue(BASE, 2);
  await enqueue('http://localhost:8081', 0);
  expect(order).toEqual([0]);

  const reader = response.body!.getReader();
  const { controller } = stream;
  controller.enqueue(new Uint8Array([1]));
  expect(await reader.read()).toEqual({ done: false, value: new Uint8Array([1]) });
  expect(order).toEqual([0]);
  controller.close();
  expect((await reader.read()).done).toBe(true);
  await Promise.all([first, second]);
  expect(order).toEqual([0, 1, 2]);
});

it('shares an explicit cap across distinct origins and skips a cancelled waiter', async () => {
  const remoteAlias = 'https://backend.example';
  const admission = new InferenceAdmission([{ endpoints: [BASE, remoteAlias], maxConcurrent: 2 }]);
  const stream = heldStream();
  const first = await admission.request(BASE, signal(), async () => stream.response);
  const second = await admission.request(remoteAlias, signal(), async () => heldStream().response);
  const controller = new AbortController();
  const skipped = vi.fn(empty);
  const cancelled = admission.request(BASE, controller.signal, skipped);
  const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  const next = vi.fn(empty);
  const pending = admission.request(remoteAlias, signal(), next);
  controller.abort();
  await rejection;
  expect(skipped).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();

  await first.body!.cancel();
  await pending;
  expect(stream.cancel).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledOnce();
  await second.body!.cancel();
});

it('cancels an admitted body on abort and releases the next request', async () => {
  const admission = new InferenceAdmission();
  const stream = heldStream();
  const controller = new AbortController();
  const response = await admission.request(BASE, controller.signal, async () => stream.response);
  const next = admission.request(BASE, signal(), empty);
  const read = expect(response.text()).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await read;
  await next;
  expect(stream.cancel).toHaveBeenCalledOnce();
});

it('releases on HTTP body cancellation, body failure and fetch rejection', async () => {
  const admission = new InferenceAdmission();
  const failed = await admission.request(BASE, signal(), async () => new Response('error', { status: 503 }));
  const stream = heldStream();
  const next = admission.request(ALIAS, signal(), async () => stream.response);
  await failed.body!.cancel();
  const response = await next;

  const error = new Error('stream failed');
  const afterFailure = admission.request(BASE, signal(), empty);
  stream.controller.error(error);
  await afterFailure;
  await expect(response.text()).rejects.toBe(error);
  await expect(
    admission.request(BASE, signal(), async () => {
      throw error;
    }),
  ).rejects.toBe(error);
  await expect(admission.request(BASE, signal(), empty)).resolves.toMatchObject({ ok: true });
});
