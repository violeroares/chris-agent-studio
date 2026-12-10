import { describe, expect, it } from 'vitest';
import {
  SECRET_CHANNEL_VERSION,
  SECRET_DECRYPT_OP,
  SECRET_ENCRYPT_OP,
  type SecretChannel,
  type SecretChannelRequest,
  type SecretPort,
} from '../shared/secrets';
import { createSecretChannel, createSecretResolver } from './secrets';

interface FakeChannelPort extends SecretPort {
  readonly requests: SecretChannelRequest[];
  closed: boolean;
  respond(id: string, ok: boolean, value?: string, message?: string): void;
  deliverRaw(data: unknown): void;
}

function createFakeChannelPort(): FakeChannelPort {
  let listener: ((event: { data: unknown }) => void) | null = null;
  const requests: SecretChannelRequest[] = [];
  const port: FakeChannelPort = {
    requests,
    closed: false,
    postMessage(message: unknown): void {
      requests.push(message as SecretChannelRequest);
    },
    start(): void {},
    close(): void {
      port.closed = true;
      listener = null;
    },
    on(_event: 'message', next: (event: { data: unknown }) => void): void {
      listener = next;
    },
    off(_event: 'message', next: (event: { data: unknown }) => void): void {
      if (listener === next) {
        listener = null;
      }
    },
    respond(id: string, ok: boolean, value?: string, message?: string): void {
      listener?.({
        data: ok
          ? { v: SECRET_CHANNEL_VERSION, kind: 'secret-response', id, ok: true, value: value ?? '' }
          : {
              v: SECRET_CHANNEL_VERSION,
              kind: 'secret-response',
              id,
              ok: false,
              message: message ?? 'failed',
            },
      });
    },
    deliverRaw(data: unknown): void {
      listener?.({ data });
    },
  };
  return port;
}

function firstRequest(port: FakeChannelPort): SecretChannelRequest {
  const request = port.requests[0];
  if (request === undefined) {
    throw new Error('no secret request was sent');
  }
  return request;
}

describe('secret channel (Core Host side)', () => {
  it('sends an encrypt request and resolves with the broker value', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port);
    const pending = channel.encrypt('sk-test-1234');
    expect(port.requests).toHaveLength(1);
    const request = firstRequest(port);
    expect(request).toMatchObject({
      v: SECRET_CHANNEL_VERSION,
      kind: 'secret-request',
      op: SECRET_ENCRYPT_OP,
      plaintext: 'sk-test-1234',
    });
    port.respond(String(request['id']), true, 'enc:sk-test-1234');
    await expect(pending).resolves.toBe('enc:sk-test-1234');
    channel.close();
  });

  it('sends a decrypt request and resolves with the plaintext', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port);
    const pending = channel.decrypt('blob-42');
    const request = firstRequest(port);
    expect(request).toMatchObject({ op: SECRET_DECRYPT_OP, ciphertext: 'blob-42' });
    port.respond(String(request['id']), true, 'sk-test-1234');
    await expect(pending).resolves.toBe('sk-test-1234');
    channel.close();
  });

  it('rejects with a CasError when the broker reports failure', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port);
    const pending = channel.encrypt('sk-test-1234');
    const request = firstRequest(port);
    port.respond(String(request['id']), false, undefined, 'secret encryption failed');
    await expect(pending).rejects.toMatchObject({ code: 'E_INTERNAL', message: 'secret encryption failed' });
    channel.close();
  });

  it('times out when the broker never answers', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port, { timeoutMs: 20 });
    const pending = channel.encrypt('sk-test-1234');
    await expect(pending).rejects.toMatchObject({ code: 'E_TIMEOUT' });
    channel.close();
  });

  it('rejects pending requests and refuses new ones after close', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port);
    const pending = channel.encrypt('sk-test-1234');
    channel.close();
    await expect(pending).rejects.toMatchObject({ code: 'E_TRANSPORT' });
    expect(port.closed).toBe(true);
    await expect(channel.encrypt('sk-test-1234')).rejects.toMatchObject({
      code: 'E_TRANSPORT',
      message: 'secret channel is closed',
    });
  });

  it('maps a postMessage failure to E_TRANSPORT', async () => {
    const port = createFakeChannelPort();
    port.postMessage = () => {
      throw new Error('port gone');
    };
    const channel = createSecretChannel(port);
    await expect(channel.encrypt('sk-test-1234')).rejects.toMatchObject({ code: 'E_TRANSPORT' });
    channel.close();
  });

  it('ignores unrelated or malformed responses', async () => {
    const port = createFakeChannelPort();
    const channel = createSecretChannel(port, { timeoutMs: 30 });
    port.deliverRaw({ nonsense: true });
    port.deliverRaw({ v: 99, kind: 'secret-response', id: 'x', ok: true, value: 'v' });
    const pending = channel.encrypt('sk-test-1234');
    const request = firstRequest(port);
    port.deliverRaw({ v: SECRET_CHANNEL_VERSION, kind: 'secret-response', id: 'other', ok: true, value: 'v' });
    port.respond(String(request['id']), true, 'enc:ok');
    await expect(pending).resolves.toBe('enc:ok');
    channel.close();
  });
});

describe('secret resolver', () => {
  const record = {
    id: 'cred_00000000000000000000000001',
    kind: 'api_key',
    providerKind: 'openai-compatible',
    label: null,
    hint: '3456',
    secretRef: 'sec_00000000000000000000000001',
    createdAt: '2026-12-10T00:00:00.000Z',
    lastUsedAt: null,
  };

  function fakeChannel(plaintext: string): SecretChannel & { decryptCalls: string[] } {
    const decryptCalls: string[] = [];
    return {
      decryptCalls,
      encrypt: async (value) => `enc:${value}`,
      decrypt: async (ciphertext) => {
        decryptCalls.push(ciphertext);
        return plaintext;
      },
      close: () => undefined,
    };
  }

  it('resolves the plaintext through the channel and marks last used', async () => {
    const channel = fakeChannel('sk-test-1234');
    const touched: string[] = [];
    const credentials = {
      get: (id: string) => (id === record.id ? record : null),
      touchLastUsed: (id: string) => touched.push(id),
    };
    const blobs = { get: (ref: string) => (ref === record.secretRef ? 'cipher-blob' : null) };
    const resolver = createSecretResolver(channel, credentials, blobs);
    await expect(resolver.resolveSecret(record.id)).resolves.toBe('sk-test-1234');
    expect(channel.decryptCalls).toEqual(['cipher-blob']);
    expect(touched).toEqual([record.id]);
  });

  it('throws a VALIDATION domain error for an unknown credential', async () => {
    const channel = fakeChannel('unused');
    const resolver = createSecretResolver(
      channel,
      { get: () => null, touchLastUsed: () => undefined },
      { get: () => 'blob' },
    );
    await expect(resolver.resolveSecret('cred_missing')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('throws an INTERNAL domain error when the blob is missing', async () => {
    const channel = fakeChannel('unused');
    const resolver = createSecretResolver(
      channel,
      { get: () => record, touchLastUsed: () => undefined },
      { get: () => null },
    );
    await expect(resolver.resolveSecret(record.id)).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('propagates channel failures untouched', async () => {
    const failing: SecretChannel = {
      encrypt: async () => 'enc',
      decrypt: async () => {
        throw new Error('broker unavailable');
      },
      close: () => undefined,
    };
    const resolver = createSecretResolver(
      failing,
      { get: () => record, touchLastUsed: () => undefined },
      { get: () => 'blob' },
    );
    await expect(resolver.resolveSecret(record.id)).rejects.toThrow('broker unavailable');
  });
});