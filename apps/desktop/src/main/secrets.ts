import {
  SECRET_CHANNEL_VERSION,
  SECRET_DECRYPT_OP,
  SECRET_ENCRYPT_OP,
  type SecretChannelRequest,
  type SecretChannelResponse,
  type SecretOp,
  type SecretPort,
} from '../shared/secrets';

/**
 * SecretBroker (main process side, R1-D7 / ADR-019): the only place that
 * touches `safeStorage`. It receives encrypt/decrypt requests over the
 * private MessagePort from the Core Host and answers with ciphertext or
 * plaintext. This module deliberately does NOT import electron — the crypto
 * backend is injected (main/index.ts wires `safeStorage.encryptStringAsync` /
 * `decryptStringAsync`), so the broker is unit-testable in plain Node.
 *
 * Security rules enforced here:
 * - failure messages are fixed strings; raw crypto errors are never
 *   forwarded (they could echo input material);
 * - the audit trail records op/outcome/duration only — never plaintext,
 *   ciphertext, ids or lengths of secret material;
 * - a disposed broker stops answering and detaches its listener.
 */

export interface SecretCrypto {
  /** Returns the encrypted representation (base64 for the SQLite TEXT blob). */
  encrypt(plaintext: string): Promise<string>;
  /** Returns the plaintext from the stored encrypted representation. */
  decrypt(ciphertext: string): Promise<string>;
}

export interface SecretAuditEntry {
  readonly op: SecretOp;
  readonly ok: boolean;
  readonly durationMs: number;
}

export interface SecretBrokerOptions {
  /** Audit sink (op/outcome/duration only). Defaults to silent. */
  readonly audit?: (entry: SecretAuditEntry) => void;
}

const ENCRYPT_FAILURE = 'secret encryption failed';
const DECRYPT_FAILURE = 'secret decryption failed';

function parseRequest(data: unknown): SecretChannelRequest | null {
  if (data === null || typeof data !== 'object') {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (record['v'] !== SECRET_CHANNEL_VERSION || record['kind'] !== 'secret-request') {
    return null;
  }
  const id = record['id'];
  if (typeof id !== 'string' || id === '') {
    return null;
  }
  const op = record['op'];
  if (op === SECRET_ENCRYPT_OP) {
    const plaintext = record['plaintext'];
    if (typeof plaintext !== 'string') {
      return null;
    }
    return { v: SECRET_CHANNEL_VERSION, kind: 'secret-request', id, op, plaintext };
  }
  if (op === SECRET_DECRYPT_OP) {
    const ciphertext = record['ciphertext'];
    if (typeof ciphertext !== 'string') {
      return null;
    }
    return { v: SECRET_CHANNEL_VERSION, kind: 'secret-request', id, op, ciphertext };
  }
  return null;
}

/**
 * Attaches the broker to `port` (the caller starts the port, mirroring the
 * R0 bridge wiring). Returns the dispose function: detaches the listener and
 * stops answering; the caller closes the port.
 */
export function createSecretBroker(
  port: SecretPort,
  crypto: SecretCrypto,
  options: SecretBrokerOptions = {},
): () => void {
  let disposed = false;

  function post(response: SecretChannelResponse): void {
    if (disposed) {
      return;
    }
    try {
      port.postMessage(response);
    } catch {
      console.error('[secrets] failed to post secret response');
    }
  }

  async function handle(data: unknown): Promise<void> {
    if (disposed) {
      return;
    }
    const request = parseRequest(data);
    if (request === null) {
      console.error('[secrets] dropped a malformed secret request');
      return;
    }
    const startedAt = Date.now();
    let ok = false;
    try {
      const value =
        request.op === SECRET_ENCRYPT_OP
          ? await crypto.encrypt(request.plaintext)
          : await crypto.decrypt(request.ciphertext);
      ok = true;
      post({
        v: SECRET_CHANNEL_VERSION,
        kind: 'secret-response',
        id: request.id,
        ok: true,
        value,
      });
    } catch {
      // Fixed message: raw errors could contain input material.
      post({
        v: SECRET_CHANNEL_VERSION,
        kind: 'secret-response',
        id: request.id,
        ok: false,
        message: request.op === SECRET_ENCRYPT_OP ? ENCRYPT_FAILURE : DECRYPT_FAILURE,
      });
    } finally {
      options.audit?.({ op: request.op, ok, durationMs: Date.now() - startedAt });
    }
  }

  const listener = (event: { data: unknown }): void => {
    void handle(event.data);
  };
  port.on('message', listener);

  return () => {
    disposed = true;
    port.off('message', listener);
  };
}