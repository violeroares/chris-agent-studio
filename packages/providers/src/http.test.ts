import { afterEach, describe, expect, it } from 'vitest';
import {
  nodeFetch,
  readJsonCapped,
  selectResponseFormat,
  toByteStream,
  type ProviderFetchInit,
  type ProviderHttpResponse,
} from './http';

const encoder = new TextEncoder();
const realFetch = globalThis.fetch;
const probeInit: ProviderFetchInit = { method: 'GET', headers: {} };

afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(response: Response): void {
  globalThis.fetch = async () => response;
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const texts: string[] = [];
  const decoder = new TextDecoder();
  for await (const chunk of toByteStream(stream)) {
    texts.push(decoder.decode(chunk));
  }
  return texts;
}

describe('toByteStream', () => {
  it('yields every chunk in order and completes', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('hello '));
        controller.enqueue(encoder.encode('world'));
        controller.close();
      },
    });
    expect(await collect(stream)).toEqual(['hello ', 'world']);
  });

  it('cancels the underlying stream on early termination', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('a'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const chunk of toByteStream(stream)) {
      expect(chunk instanceof Uint8Array).toBe(true);
      break;
    }
    expect(cancelled).toBe(true);
  });

  it('propagates stream errors to the iterator consumer', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('partial'));
        controller.error(new Error('boom'));
      },
    });
    await expect(collect(stream)).rejects.toThrow('boom');
  });
});

describe('nodeFetch (real Response bodies)', () => {
  it('keeps json() usable — the body is not pre-locked (block 7 E2E regression)', async () => {
    stubFetch(new Response(JSON.stringify({ hello: 'world' }), { status: 200 }));
    const response = await nodeFetch('http://127.0.0.1/probe', probeInit);
    expect(response.ok).toBe(true);
    expect(await response.json()).toEqual({ hello: 'world' });
  });

  it('keeps text() usable for failure details', async () => {
    stubFetch(new Response('invalid key', { status: 401 }));
    const response = await nodeFetch('http://127.0.0.1/probe', probeInit);
    expect(response.ok).toBe(false);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('invalid key');
  });

  it('streams the body lazily as byte chunks', async () => {
    const payload = 'data: hello\n\ndata: [DONE]\n\n';
    stubFetch(
      new Response(encoder.encode(payload), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    const response = await nodeFetch('http://127.0.0.1/probe', probeInit);
    expect(response.body).not.toBeNull();
    const decoder = new TextDecoder();
    let received = '';
    if (response.body !== null) {
      for await (const chunk of response.body) {
        received += decoder.decode(chunk, { stream: true });
      }
    }
    expect(received).toBe(payload);
  });

  it('exposes a null body for responses without one', async () => {
    stubFetch(new Response(null, { status: 204 }));
    const response = await nodeFetch('http://127.0.0.1/probe', probeInit);
    expect(response.body).toBeNull();
  });
});

describe('selectResponseFormat (R1-UX.1 audit P2: dispatch by Content-Type)', () => {
  const responseWith = (headers?: Readonly<Record<string, string>>): ProviderHttpResponse => ({
    ok: true,
    status: 200,
    ...(headers !== undefined ? { headers } : {}),
    json: async () => ({}),
    text: async () => '',
    body: null,
  });

  it('maps event-stream types to sse', () => {
    expect(selectResponseFormat(responseWith({ 'content-type': 'text/event-stream' }))).toBe('sse');
    expect(
      selectResponseFormat(responseWith({ 'content-type': 'TEXT/EVENT-STREAM; charset=utf-8' })),
    ).toBe('sse');
  });

  it('maps json types to json', () => {
    expect(selectResponseFormat(responseWith({ 'content-type': 'application/json' }))).toBe('json');
    expect(
      selectResponseFormat(responseWith({ 'content-type': 'application/vnd.api+json' })),
    ).toBe('json');
  });

  it('maps other explicit types to unexpected', () => {
    expect(selectResponseFormat(responseWith({ 'content-type': 'text/html' }))).toBe('unexpected');
    expect(selectResponseFormat(responseWith({ 'content-type': 'text/plain' }))).toBe('unexpected');
  });

  it('maps missing or empty content-type to unknown', () => {
    expect(selectResponseFormat(responseWith(undefined))).toBe('unknown');
    expect(selectResponseFormat(responseWith({}))).toBe('unknown');
    expect(selectResponseFormat(responseWith({ 'content-type': '' }))).toBe('unknown');
  });

  it('finds content-type regardless of the header key casing', () => {
    expect(selectResponseFormat(responseWith({ 'Content-Type': 'application/json' }))).toBe('json');
  });
});

describe('readJsonCapped (R1-UX.1 audit P2: bounded body reads)', () => {
  const streamOfText = (text: string): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    });

  it('parses a body within the cap', async () => {
    expect(await readJsonCapped(streamOfText('{"a":1}'), 64)).toEqual({ a: 1 });
  });

  it('throws a typed error when the body exceeds the cap', async () => {
    await expect(
      readJsonCapped(streamOfText(`{"a":"${'x'.repeat(200)}"}`), 64),
    ).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'response body exceeds the size limit',
    });
  });

  it('propagates malformed JSON as a parse failure', async () => {
    await expect(readJsonCapped(streamOfText('{not json'), 64)).rejects.toThrow();
  });

  it('cancels the stream when the cap is exceeded (thread released)', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(encoder.encode('x'.repeat(128)));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(readJsonCapped(stream, 64)).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
    expect(cancelled).toBe(true);
  });
});