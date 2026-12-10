/**
 * Minimal injectable HTTP abstraction for providers. Concept ported from the
 * experimental core's `FetchLike` (adapters/openai-compatible.ts); audit §6
 * uses its HTTP classification and tests as the specification. Unlike the
 * core's json/text-only FetchLike, streaming requires exposing the response
 * body as a byte stream so tests can yield fragmented chunks.
 */

import { DomainError } from '@cas/protocol';

/** A stream of byte chunks (e.g. a server-sent-events response body). */
export type ByteStream = AsyncIterable<Uint8Array>;

export interface ProviderFetchInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly signal?: AbortSignal;
  /**
   * Redirect policy (R1-UX.1 audit P1): authenticated transports use
   * `'error'` so a 3xx response can never carry the credential header to
   * another origin; unauthenticated requests keep the fetch default
   * (`'follow'`). Adapters decide; `nodeFetch` honours the value.
   */
  readonly redirect?: 'error' | 'follow';
}

/**
 * Hard cap for error-body reads in `nodeFetch` (R1-UX.1 audit P1: "Limitar
 * cuánto se lee"). Error bodies are classified locally and never published,
 * so a hostile or broken server cannot make the Core Host buffer an
 * unbounded payload just to produce a typed failure.
 */
export const MAX_TEXT_READ_CHARS = 4096;

/**
 * Hard cap for successful JSON body reads in `nodeFetch` (R1-UX.1 audit P2:
 * "Limitar el tamaño de frames y cuerpos"). Completion JSON is bounded in
 * practice by the model output reservation; the cap only stops a hostile or
 * broken server from making the Core Host buffer an unbounded payload.
 */
export const MAX_JSON_BODY_CHARS = 16 * 1024 * 1024;

/**
 * Reads a JSON body with a hard character cap: stops and cancels the stream
 * when the cap is exceeded (typed error, thread released) so an oversized
 * payload can never be buffered fully just to be rejected.
 */
export async function readJsonCapped(
  stream: ReadableStream<Uint8Array>,
  maxChars: number,
): Promise<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value, { stream: true });
      if (text.length > maxChars) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'response body exceeds the size limit', {
          retryable: false,
        });
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Stream already closed or errored.
    } finally {
      reader.releaseLock();
    }
  }
  return JSON.parse(text + decoder.decode());
}

/**
 * Reads a response body as text with a hard character cap: stops pulling
 * chunks at the cap and cancels the rest of the stream. Decoding is UTF-8
 * (the de-facto encoding of provider error bodies); multi-byte sequences
 * split across chunks are handled by the streaming decoder.
 */
async function readTextCapped(
  stream: ReadableStream<Uint8Array>,
  maxChars: number,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let text = '';
  try {
    while (text.length < maxChars) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Stream already closed or errored.
    } finally {
      reader.releaseLock();
    }
  }
  return text.slice(0, maxChars);
}

export interface ProviderHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText?: string;
  /** Lower-cased response headers (retry-after, content-type, ...). */
  readonly headers?: Readonly<Record<string, string>>;
  json(): Promise<unknown>;
  text(): Promise<string>;
  /** Streaming body as byte chunks; null when the backend exposes none. */
  readonly body: ByteStream | null;
}

/**
 * Response-format dispatch for completion calls (R1-UX.1 audit P2: "Despachar
 * por Content-Type, rechazar formatos inesperados"). The previous rule
 * (`body === null` → JSON) sent every normal HTTP JSON response — which has a
 * body — into the SSE parser. 'unknown' means the server sent no Content-Type
 * at all; adapters then fall back to body presence (legacy behaviour) so
 * header-less local servers keep working.
 */
export type ResponseFormat = 'sse' | 'json' | 'unexpected' | 'unknown';

export function selectResponseFormat(response: ProviderHttpResponse): ResponseFormat {
  let contentType = '';
  for (const [key, value] of Object.entries(response.headers ?? {})) {
    if (key.toLowerCase() === 'content-type') {
      contentType = value.toLowerCase();
      break;
    }
  }
  if (contentType === '') {
    return 'unknown';
  }
  if (contentType.includes('event-stream')) {
    return 'sse';
  }
  if (contentType.includes('json')) {
    return 'json';
  }
  return 'unexpected';
}

export type ProviderFetch = (
  url: string,
  init: ProviderFetchInit,
) => Promise<ProviderHttpResponse>;

/**
 * Adapts a web `ReadableStream<Uint8Array>` (fetch response body) to the
 * `ByteStream` port through a reader loop, so the SSE parser depends only on
 * async iteration. The lock is released on completion, error and early
 * termination (audit A-09 spirit: no leaked resources on cancellation).
 */
export function toByteStream(stream: ReadableStream<Uint8Array>): ByteStream {
  const reader = stream.getReader();
  let released = false;
  const release = (): void => {
    if (!released) {
      released = true;
      try {
        reader.releaseLock();
      } catch {
        // Already released or cancelled; nothing to clean up.
      }
    }
  };
  return {
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      return {
        async next(): Promise<IteratorResult<Uint8Array>> {
          try {
            const { done, value } = await reader.read();
            if (done) {
              release();
              return { done: true, value: undefined };
            }
            return { done: false, value };
          } catch (error) {
            release();
            throw error;
          }
        },
        async return(): Promise<IteratorResult<Uint8Array>> {
          // Cancel the underlying stream first (releases the source), then
          // release the reader lock; errors here are best-effort.
          try {
            await reader.cancel();
          } catch {
            // Stream already closed or errored.
          }
          release();
          return { done: true, value: undefined };
        },
      };
    },
  };
}

/** Production `ProviderFetch` over the global fetch (Core Host runs on Node >= 24). */
export const nodeFetch: ProviderFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body !== undefined ? { body: init.body } : {}),
    ...(init.signal !== undefined ? { signal: init.signal } : {}),
    // R1-UX.1 audit P1: authenticated transports block redirects; the
    // default 'follow' only applies to unauthenticated requests.
    redirect: init.redirect ?? 'follow',
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const raw = response.body;
  // Lazy byte stream: `toByteStream` takes a reader, which locks the body,
  // so wrapping it eagerly made every `json()`/`text()` consumer fail with
  // "Body has already been read" (health probes and model discovery; found
  // by the R1 block 7 conversation E2E against a live server). The stream is
  // created on first `.body` access only; consumers use one body path per
  // response.
  let cached: ByteStream | null | undefined;
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers,
    json: () => (raw === null ? response.json() : readJsonCapped(raw, MAX_JSON_BODY_CHARS)),
    // Bounded error-body read (R1-UX.1 audit P1): never buffers an
    // unbounded remote payload; the text is used for local classification
    // only and is never published.
    text: () => (raw === null ? Promise.resolve('') : readTextCapped(raw, MAX_TEXT_READ_CHARS)),
    get body(): ByteStream | null {
      if (cached === undefined) {
        cached = raw === null ? null : toByteStream(raw as ReadableStream<Uint8Array>);
      }
      return cached;
    },
  };
};