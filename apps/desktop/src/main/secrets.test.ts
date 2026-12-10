import { describe, expect, it, vi } from 'vitest';
import {
  SECRET_CHANNEL_VERSION,
  SECRET_DECRYPT_OP,
  SECRET_ENCRYPT_OP,
  type SecretChannelResponse,
  type SecretPort,
} from '../shared/secrets';
import { createSecretBroker, type SecretAuditEntry, type SecretCrypto } from './secrets';

interface FakeSecretPort extends SecretPort {
  readonly posted: SecretChannelResponse[];
  deliver(data: unknown): void;
}

function createFakeSecretPort(): FakeSecretPort {
  let listener: ((event: { data: unknown }) => void) | null = null;
  const posted: SecretChannelResponse[] = [];
  return {
    posted,
    postMessage(message: unknown): void {
      posted.push(message as SecretChannelResponse);
    },
    start(): void {},
    close(): void {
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
    deliver(data: unknown): void {
      listener?.({ data });
    },
  };
}

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function request(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    v: SECRET_CHANNEL_VERSION,
    kind: 'secret-request',
    id: 'r1',
    op: SECRET_ENCRYPT_OP,
    plaintext: 'sk-test-1234',
    ...overrides,
  };
}

describe('SecretBroker (main)', () => {
  it('encrypts a request through the injected crypto', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => `enc:${plaintext}`,
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const dispose = createSecretBroker(port, crypto);
    port.deliver(request({}));
    await flush();
    expect(port.posted).toHaveLength(1);
    expect(port.posted[0]).toEqual({
      v: SECRET_CHANNEL_VERSION,
      kind: 'secret-response',
      id: 'r1',
      ok: true,
      value: 'enc:sk-test-1234',
    });
    dispose();
  });

  it('decrypts a request through the injected crypto', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => `enc:${plaintext}`,
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const dispose = createSecretBroker(port, crypto);
    port.deliver(
      request({
        id: 'r2',
        op: SECRET_DECRYPT_OP,
        plaintext: undefined,
        ciphertext: 'blob-42',
      }),
    );
    await flush();
    expect(port.posted[0]).toMatchObject({ id: 'r2', ok: true, value: 'dec:blob-42' });
    dispose();
  });

  it('never forwards raw crypto errors (fixed secret-free message)', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async () => {
        throw new Error('leaked sk-secret-material');
      },
      decrypt: async () => 'unused',
    };
    const dispose = createSecretBroker(port, crypto);
    port.deliver(request({}));
    await flush();
    expect(port.posted[0]).toMatchObject({ ok: false, message: 'secret encryption failed' });
    expect(JSON.stringify(port.posted)).not.toContain('sk-secret-material');
    expect(JSON.stringify(port.posted)).not.toContain('sk-test-1234');
    dispose();
  });

  it('audits op/outcome/duration without secret material', async () => {
    const port = createFakeSecretPort();
    const entries: SecretAuditEntry[] = [];
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => {
        if (plaintext === 'fail-me') {
          throw new Error('boom');
        }
        return `enc:${plaintext}`;
      },
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const dispose = createSecretBroker(port, crypto, {
      audit: (entry) => entries.push(entry),
    });
    port.deliver(request({ id: 'a', plaintext: 'sk-good-9999' }));
    port.deliver(request({ id: 'b', plaintext: 'fail-me' }));
    port.deliver(
      request({ id: 'c', op: SECRET_DECRYPT_OP, plaintext: undefined, ciphertext: 'blob-7' }),
    );
    await flush();
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.ok)).toEqual([true, false, true]);
    expect(entries.every((entry) => typeof entry.durationMs === 'number')).toBe(true);
    const auditDump = JSON.stringify(entries);
    expect(auditDump).not.toContain('sk-good-9999');
    expect(auditDump).not.toContain('blob-7');
    expect(auditDump).not.toContain('fail-me');
    dispose();
  });

  it('drops malformed requests without answering', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => `enc:${plaintext}`,
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dispose = createSecretBroker(port, crypto);
    port.deliver(null);
    port.deliver('text');
    port.deliver(request({ v: 99 }));
    port.deliver(request({ kind: 'request' }));
    port.deliver(request({ id: '' }));
    port.deliver(request({ op: 'secret.unknown' }));
    port.deliver(request({ plaintext: undefined }));
    await flush();
    expect(port.posted).toHaveLength(0);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    dispose();
  });

  it('correlates concurrent requests by id', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => `enc:${plaintext}`,
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const dispose = createSecretBroker(port, crypto);
    port.deliver(request({ id: 'first', plaintext: 'key-one' }));
    port.deliver(request({ id: 'second', plaintext: 'key-two' }));
    await flush();
    expect(port.posted).toHaveLength(2);
    expect(port.posted[0]).toMatchObject({ id: 'first', value: 'enc:key-one' });
    expect(port.posted[1]).toMatchObject({ id: 'second', value: 'enc:key-two' });
    dispose();
  });

  it('dispose detaches the listener and stops answering', async () => {
    const port = createFakeSecretPort();
    const crypto: SecretCrypto = {
      encrypt: async (plaintext) => `enc:${plaintext}`,
      decrypt: async (ciphertext) => `dec:${ciphertext}`,
    };
    const dispose = createSecretBroker(port, crypto);
    dispose();
    port.deliver(request({}));
    await flush();
    expect(port.posted).toHaveLength(0);
  });
});