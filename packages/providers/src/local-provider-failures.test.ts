import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import { httpStatusError, mapProtocolError, redactProviderDetail, reportsNoResources, transportError } from './errors';
import { CLOUD_CONNECT_MS, providerTimeouts } from './timeouts';

/** E1: what CAS 0.0.4 did against Ollama and Basalt while dogfooding. */
describe('deadlines', () => {
  it('waits for a local model to load instead of giving up at 30 s', () => {
    expect(providerTimeouts('local').connectMs).toBe(300_000);
    expect(providerTimeouts('cloud').connectMs).toBe(CLOUD_CONNECT_MS);
  });

  it('takes the wait the user set, within what the transport allows for headers', () => {
    expect(providerTimeouts('local', 900)).toEqual({ connectMs: 300_000, firstByteMs: 900_000, idleMs: 900_000 });
    expect(providerTimeouts('cloud', 60)).toEqual({ connectMs: 60_000, firstByteMs: 60_000, idleMs: 60_000 });
  });

  it('calls Node’s own header deadline a timeout, not a failed connection', () => {
    const failure = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } });
    expect(transportError(failure).code).toBe('TIMEOUT');
    expect(transportError(new TypeError('fetch failed')).code).toBe('CONNECTIVITY');
  });
});

describe('what the provider says', () => {
  const basalt = 'RAM low (2007 MiB free < 2048 MiB guard): request stopped; lower --resident-budget-gib';

  it('recognizes a machine without room and does not insist', () => {
    for (const said of [basalt, 'CUDA out of memory', 'model requires more system memory (20 GiB) than is available']) {
      expect(reportsNoResources(said), said).toBe(true);
    }
    const error = httpStatusError(500, JSON.stringify({ error: { message: basalt } }), undefined, true);
    expect(error).toMatchObject({ code: 'ENGINE_OUT_OF_MEMORY', retryable: false });
    expect(error.details?.['providerDetail']).toContain('RAM low');
    expect(mapProtocolError(undefined, 'server_error', 'stream', basalt).code).toBe('ENGINE_OUT_OF_MEMORY');
  });

  it('publishes nothing of a remote body', () => {
    const error = httpStatusError(500, 'internal detail');
    expect(error).toBeInstanceOf(DomainError);
    expect(error.details).toEqual({ status: 500 });
  });

  it('removes secrets and personal data from a local excerpt', () => {
    const text = redactProviderDetail(
      'Authorization: Bearer abc123 key sk-live-9 at http://user:pw@host C:\\Users\\chris\\m mail a@b.com 0123456789abcdef0123456789abcdef',
    );
    for (const secret of ['abc123', 'sk-live-9', 'user:pw', 'chris', 'a@b.com', '0123456789abcdef']) expect(text).not.toContain(secret);
  });
});
