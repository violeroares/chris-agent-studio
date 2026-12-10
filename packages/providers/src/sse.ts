import { DomainError } from '@cas/protocol';
import type { ByteStream } from './http';

/** One server-sent event: the joined `data` lines plus the optional `event` field. */
export interface SseMessage {
  readonly data: string;
  readonly event?: string;
}

/**
 * Hard cap for a single server-sent event frame (R1-UX.1 audit P2: "el parser
 * acumula datos hasta encontrar un delimitador sin límite de tamaño"). A frame
 * larger than this is a hostile or broken server: fail typed and release the
 * stream instead of buffering without bound. 1 MiB is far above any legitimate
 * chat delta or usage payload.
 */
export const MAX_SSE_FRAME_CHARS = 1_048_576;

function frameTooLarge(): DomainError {
  return new DomainError(
    'PROVIDER_UNAVAILABLE',
    'server-sent event frame exceeds the size limit',
    { retryable: false },
  );
}

/**
 * Incremental SSE parser over a byte stream. Implements the WHATWG
 * event-stream field rules that matter for model providers: comment lines
 * (`:` prefix) ignored, multiple `data:` lines joined with `\n`, one leading
 * space after the colon removed, events delimited by a blank line, `\r\n`
 * and `\r` normalized to `\n`. The final unterminated block is flushed at
 * end-of-stream because some engines omit the trailing blank line after
 * `data: [DONE]`.
 */
export async function* parseSse(
  stream: ByteStream,
  signal?: AbortSignal,
): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  for await (const chunk of stream) {
    if (signal?.aborted === true) {
      throw new DomainError('CANCELLED', 'Event stream cancelled', { retryable: false });
    }
    buffer += decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n').replace(/\r(?!$)/g, '\n');
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      if (boundary > MAX_SSE_FRAME_CHARS) {
        throw frameTooLarge();
      }
      const message = parseEventBlock(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      if (message !== null) {
        yield message;
      }
      boundary = buffer.indexOf('\n\n');
    }
    // No delimiter found: the pending frame must stay bounded (audit P2).
    if (buffer.length > MAX_SSE_FRAME_CHARS) {
      throw frameTooLarge();
    }
  }
  buffer += decoder.decode();
  buffer = buffer.replace(/\r\n/g, '\n');
  const tail = parseEventBlock(buffer);
  if (tail !== null) {
    yield tail;
  }
}

function parseEventBlock(block: string): SseMessage | null {
  if (block === '') {
    return null;
  }
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) {
      continue;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'event') {
      event = value;
    }
    // Other fields (id, retry) are irrelevant for provider streaming.
  }
  if (dataLines.length === 0) {
    return null;
  }
  const data = dataLines.join('\n');
  // WHATWG event-stream: an event whose data buffer is empty is not dispatched.
  if (data === '') {
    return null;
  }
  const message: { data: string; event?: string } = { data };
  if (event !== undefined) {
    message.event = event;
  }
  return message;
}