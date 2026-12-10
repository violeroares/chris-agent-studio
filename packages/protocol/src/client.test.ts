import { describe, expect, it, vi } from 'vitest';
import { CasError, StudioClient, type StudioTransport } from './index';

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
