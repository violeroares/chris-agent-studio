import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import type { ByteStream } from './http';
import { MAX_SSE_FRAME_CHARS, parseSse } from './sse';

const encoder = new TextEncoder();

function streamOf(chunks: string[]): ByteStream {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      for (const chunk of chunks) {
        yield encoder.encode(chunk);
      }
    },
  };
}

async function collect(stream: ByteStream, signal?: AbortSignal): Promise<{ data: string; event?: string }[]> {
  const messages: { data: string; event?: string }[] = [];
  for await (const message of parseSse(stream, signal)) {
    messages.push(message);
  }
  return messages;
}

describe('parseSse', () => {
  it('parses simple data events', async () => {
    const messages = await collect(streamOf(['data: hello\n\ndata: world\n\n']));
    expect(messages).toEqual([{ data: 'hello' }, { data: 'world' }]);
  });

  it('reassembles events split mid-line across chunks', async () => {
    const messages = await collect(streamOf(['data: {"a', '":1}\n\ndata: [DONE]\n\n']));
    expect(messages).toEqual([{ data: '{"a":1}' }, { data: '[DONE]' }]);
  });

  it('decodes multi-byte characters split across chunks', async () => {
    const encoded = encoder.encode('data: ñandú\n\n');
    const half = Math.floor(encoded.byteLength / 2);
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoded.slice(0, half);
        yield encoded.slice(half);
      },
    };
    const messages = await collect(stream);
    expect(messages).toEqual([{ data: 'ñandú' }]);
  });

  it('joins multiple data lines with a newline', async () => {
    const messages = await collect(streamOf(['data: a\ndata: b\n\n']));
    expect(messages).toEqual([{ data: 'a\nb' }]);
  });

  it('ignores comment lines and unknown fields', async () => {
    const messages = await collect(streamOf([': ping\nid: 7\nretry: 100\ndata: x\n\n']));
    expect(messages).toEqual([{ data: 'x' }]);
  });

  it('captures the event field', async () => {
    const messages = await collect(streamOf(['event: error\ndata: {}\n\n']));
    expect(messages).toEqual([{ data: '{}', event: 'error' }]);
  });

  it('does not dispatch events with empty data', async () => {
    const messages = await collect(streamOf(['data:\n\n: keep-alive\n\n']));
    expect(messages).toEqual([]);
  });

  it('normalizes CRLF line endings', async () => {
    const messages = await collect(streamOf(['data: a\r\n\r\nevent: ping\r\ndata: b\r\n\r\n']));
    expect(messages).toEqual([{ data: 'a' }, { data: 'b', event: 'ping' }]);
  });

  it('flushes a final block without trailing blank line', async () => {
    const messages = await collect(streamOf(['data: tail']));
    expect(messages).toEqual([{ data: 'tail' }]);
  });

  it('handles an event split exactly at the boundary', async () => {
    const messages = await collect(streamOf(['data: a\n', '\ndata: b\n\n']));
    expect(messages).toEqual([{ data: 'a' }, { data: 'b' }]);
  });

  it('throws CANCELLED when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(collect(streamOf(['data: a\n\n']), controller.signal)).rejects.toSatisfy(
      (error: unknown) => error instanceof DomainError && error.code === 'CANCELLED',
    );
  });

  it('throws CANCELLED when aborted between chunks', async () => {
    const controller = new AbortController();
    const stream: ByteStream = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        yield encoder.encode('data: a\n\n');
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        yield encoder.encode('data: b\n\n');
      },
    };
    const pending = collect(stream, controller.signal);
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toSatisfy(
      (error: unknown) => error instanceof DomainError && error.code === 'CANCELLED',
    );
  });
});

describe('parseSse frame bound (R1-UX.1 audit P2: "acotar el tamaño de frame")', () => {
  it('throws PROVIDER_UNAVAILABLE on an unterminated frame over the limit', async () => {
    const huge = `data: ${'x'.repeat(MAX_SSE_FRAME_CHARS + 100)}`;
    await expect(collect(streamOf([huge]))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'server-sent event frame exceeds the size limit',
    });
  });

  it('throws on a delimited frame over the limit', async () => {
    const huge = `data: ${'y'.repeat(MAX_SSE_FRAME_CHARS + 10)}\n\n`;
    await expect(collect(streamOf([huge]))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
  });

  it('bounds accumulation across chunks (no delimiter ever arrives)', async () => {
    const chunks: string[] = ['data: '];
    for (let i = 0; i < 20; i += 1) {
      chunks.push('w'.repeat(64 * 1024));
    }
    await expect(collect(streamOf(chunks))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
  });

  it('accepts a frame whose boundary is exactly at the limit', async () => {
    const data = 'z'.repeat(MAX_SSE_FRAME_CHARS - 'data: '.length);
    const messages = await collect(streamOf([`data: ${data}\n\n`]));
    expect(messages).toEqual([{ data }]);
  });
});