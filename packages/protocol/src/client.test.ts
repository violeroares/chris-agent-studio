import { describe, expect, it, vi } from 'vitest';
import { CasError, DEFAULT_REQUEST_TIMEOUT_MS, StudioClient, type StudioTransport } from './index';

class FakeTransport implements StudioTransport {
  readonly sent: unknown[] = [];
  private handler: ((data: unknown) => void) | null = null;
  closed = false;

  send(data: unknown): void {
    this.sent.push(data);
  }

  onMessage(handler: (data: unknown) => void): () => void {
    this.handler = handler;
    return () => {
      this.handler = null;
    };
  }

  close(): void {
    this.closed = true;
  }

  emit(data: unknown): void {
    this.handler?.(data);
  }
}

describe('StudioClient', () => {
  it('resolves a request with the response result', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('app.info');
    const request = transport.sent[0] as { id: string; method: string };
    expect(request.method).toBe('app.info');
    transport.emit({ v: 1, kind: 'response', id: request.id, ok: true, result: { name: 'x' } });
    await expect(promise).resolves.toEqual({ name: 'x' });
    client.dispose();
  });

  it('rejects with CasError on an error response', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('nope');
    const request = transport.sent[0] as { id: string };
    transport.emit({
      v: 1,
      kind: 'response',
      id: request.id,
      ok: false,
      error: { code: 'E_METHOD_NOT_FOUND', message: 'unknown method' },
    });
    await expect(promise).rejects.toBeInstanceOf(CasError);
    await expect(promise).rejects.toMatchObject({ code: 'E_METHOD_NOT_FOUND' });
    client.dispose();
  });

  it('ignores malformed messages and responses for unknown ids', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    transport.emit({ garbage: true });
    transport.emit({ v: 1, kind: 'response', id: 'unknown', ok: true });
    const unsubscribe = client.onEvent('app.ready', () => undefined);
    unsubscribe();
    client.dispose();
  });

  it('times out a request', async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('app.info', undefined, { timeoutMs: 1000 });
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    client.dispose();
    vi.useRealTimers();
  });

  it('aborts a request via AbortSignal', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const promise = client.request('app.info', undefined, { signal: controller.signal });
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_ABORTED' });
    controller.abort();
    await assertion;
    client.dispose();
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    controller.abort();
    await expect(client.request('app.info', undefined, { signal: controller.signal })).rejects.toMatchObject({
      code: 'E_ABORTED',
    });
    expect(transport.sent).toHaveLength(0);
    client.dispose();
  });

  it('dispatches events to handlers until unsubscribed', () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const handler = vi.fn();
    const unsubscribe = client.onEvent('app.ready', handler);
    transport.emit({ v: 1, kind: 'event', event: 'app.ready', payload: { startedAt: 'x' } });
    expect(handler).toHaveBeenCalledTimes(1);
    unsubscribe();
    transport.emit({ v: 1, kind: 'event', event: 'app.ready', payload: { startedAt: 'x' } });
    expect(handler).toHaveBeenCalledTimes(1);
    client.dispose();
  });

  it('passes the optional per-topic seq to event handlers (R1)', () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const handler = vi.fn();
    client.onEvent('run.delta', handler);
    transport.emit({ v: 1, kind: 'event', event: 'run.delta', seq: 7, payload: { text: 'a' } });
    expect(handler).toHaveBeenCalledWith({ text: 'a' }, 7);
    transport.emit({ v: 1, kind: 'event', event: 'run.delta', payload: { text: 'b' } });
    expect(handler).toHaveBeenLastCalledWith({ text: 'b' }, undefined);
    client.dispose();
  });

  it('dispose rejects pending requests and closes the transport', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('app.info');
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_TRANSPORT' });
    client.dispose();
    await assertion;
    expect(transport.closed).toBe(true);
    await expect(client.request('app.info')).rejects.toMatchObject({ code: 'E_TRANSPORT' });
  });

  it('wraps transport send failures as E_TRANSPORT', async () => {
    const transport = new FakeTransport();
    transport.send = () => {
      throw new Error('port closed');
    };
    const client = new StudioClient(transport);
    await expect(client.request('app.info')).rejects.toMatchObject({
      code: 'E_TRANSPORT',
      details: 'port closed',
    });
    client.dispose();
  });
});

describe('StudioClient abort listener cleanup (H06)', () => {
  it('detaches the abort listener when the request resolves', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const promise = client.request('app.info', undefined, { signal: controller.signal });
    const request = transport.sent[0] as { id: string };
    expect(addSpy).toHaveBeenCalledTimes(1);
    transport.emit({ v: 1, kind: 'response', id: request.id, ok: true, result: {} });
    await promise;
    expect(removeSpy).toHaveBeenCalledTimes(1);
    const addedListener = addSpy.mock.calls[0]?.[1];
    expect(removeSpy.mock.calls[0]?.[0]).toBe('abort');
    expect(removeSpy.mock.calls[0]?.[1]).toBe(addedListener);
    client.dispose();
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('detaches the abort listener when the request times out', async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const promise = client.request('app.info', undefined, {
      signal: controller.signal,
      timeoutMs: 1000,
    });
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(removeSpy).toHaveBeenCalledTimes(1);
    client.dispose();
    vi.useRealTimers();
    removeSpy.mockRestore();
  });

  it('detaches the abort listener when the transport send fails', async () => {
    const transport = new FakeTransport();
    transport.send = () => {
      throw new Error('port closed');
    };
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    await expect(
      client.request('app.info', undefined, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'E_TRANSPORT' });
    expect(removeSpy).toHaveBeenCalledTimes(1);
    client.dispose();
    removeSpy.mockRestore();
  });

  it('detaches the abort listener of pending requests on dispose', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const promise = client.request('app.info', undefined, { signal: controller.signal });
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_TRANSPORT' });
    client.dispose();
    await assertion;
    expect(removeSpy).toHaveBeenCalledTimes(1);
    removeSpy.mockRestore();
  });

  it('supports reusing one signal across sequential requests', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const first = client.request('app.info', undefined, { signal: controller.signal });
    const firstRequest = transport.sent[0] as { id: string };
    transport.emit({ v: 1, kind: 'response', id: firstRequest.id, ok: true, result: 1 });
    await expect(first).resolves.toBe(1);
    const second = client.request('threads.list', undefined, { signal: controller.signal });
    controller.abort();
    await expect(second).rejects.toMatchObject({ code: 'E_ABORTED' });
    // One listener per request, each detached on its terminal path.
    expect(addSpy).toHaveBeenCalledTimes(2);
    expect(removeSpy).toHaveBeenCalledTimes(2);
    client.dispose();
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('aborting an RPC wait does not cancel the run (server-side semantics)', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const controller = new AbortController();
    const completed = vi.fn();
    client.onEvent('run.completed', completed);
    const promise = client.request(
      'chat.send',
      { threadId: 'thr_x', text: 'hola', modelRef: { providerId: 'prv_x', modelId: 'm1' } },
      { signal: controller.signal },
    );
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_ABORTED' });
    controller.abort();
    await assertion;
    // The run keeps executing server-side: a late response for the aborted
    // wait is ignored and the completion event still reaches subscribers.
    const request = transport.sent[0] as { id: string };
    transport.emit({ v: 1, kind: 'response', id: request.id, ok: true, result: {} });
    transport.emit({
      v: 1,
      kind: 'event',
      event: 'run.completed',
      payload: { runId: 'run_x', threadId: 'thr_x', status: 'completed', at: '2026-12-10T00:00:00.000Z' },
    });
    expect(completed).toHaveBeenCalledTimes(1);
    // Cancelling the RPC wait must never be conflated with run.cancel.
    const methods = transport.sent.map((entry) => (entry as { method?: string }).method);
    expect(methods).not.toContain('run.cancel');
    client.dispose();
  });
});

describe('StudioClient bounded waits (H03)', () => {
  it('bounds RPC waits with the default timeout when none is given', async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('app.info');
    const assertion = expect(promise).rejects.toMatchObject({ code: 'E_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
    await assertion;
    client.dispose();
    vi.useRealTimers();
  });

  it('dispose carries a reason into the pending rejections', async () => {
    const transport = new FakeTransport();
    const client = new StudioClient(transport);
    const promise = client.request('app.info');
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'E_TRANSPORT',
      message: 'core host disconnected',
    });
    client.dispose('core host disconnected');
    await assertion;
    expect(transport.closed).toBe(true);
  });
});
