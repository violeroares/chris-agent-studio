import type { SecretResolverPort } from '@cas/core';
import { CasError, DomainError } from '@cas/protocol';
import type { CredentialRecord } from '@cas/persistence';
import {
  SECRET_CHANNEL_VERSION,
  SECRET_DECRYPT_OP,
  SECRET_ENCRYPT_OP,
  type SecretChannel,
  type SecretChannelResponse,
  type SecretOp,
  type SecretPort,
} from '../shared/secrets';

/**
 * Core Host side of the private secret channel (R1-D7): correlates
 * encrypt/decrypt requests with main's SecretBroker over the MessagePort
 * received in the `attach` message. Plus the SecretResolverPort adapter the
 * provider registry uses to turn a credentialId into its plaintext key —
 * ciphertext is read from SQLite and decrypted in main; plaintext never
 * touches persistence, logs or the renderer.
 */

const DEFAULT_TIMEOUT_MS = 10_000;

export interface SecretChannelOptions {
  readonly timeoutMs?: number;
}

interface PendingSecret {
  readonly resolve: (value: string) => void;
  readonly reject: (error: CasError) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

function parseResponse(data: unknown): SecretChannelResponse | null {
  if (data === null || typeof data !== 'object') {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (record['v'] !== SECRET_CHANNEL_VERSION || record['kind'] !== 'secret-response') {
    return null;
  }
  const id = record['id'];
  if (typeof id !== 'string' || id === '') {
    return null;
  }
  if (record['ok'] === true) {
    const value = record['value'];
    if (typeof value !== 'string') {
      return null;
    }
    return { v: SECRET_CHANNEL_VERSION, kind: 'secret-response', id, ok: true, value };
  }
  if (record['ok'] === false) {
    const message = record['message'];
    if (typeof message !== 'string') {
      return null;
    }
    return { v: SECRET_CHANNEL_VERSION, kind: 'secret-response', id, ok: false, message };
  }
  return null;
}

/** Creates the channel over `port` (starts the port; close() releases it). */
export function createSecretChannel(port: SecretPort, options: SecretChannelOptions = {}): SecretChannel {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pending = new Map<string, PendingSecret>();
  let counter = 0;
  let closed = false;

  const listener = (event: { data: unknown }): void => {
    const response = parseResponse(event.data);
    if (response === null) {
      return;
    }
    const entry = pending.get(response.id);
    if (entry === undefined) {
      return;
    }
    pending.delete(response.id);
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }
    if (response.ok) {
      entry.resolve(response.value);
    } else {
      entry.reject(new CasError('E_INTERNAL', response.message));
    }
  };
  port.on('message', listener);
  port.start();

  function request(op: SecretOp, payload: Record<string, string>): Promise<string> {
    if (closed) {
      return Promise.reject(new CasError('E_TRANSPORT', 'secret channel is closed'));
    }
    counter += 1;
    const id = `sec-${Date.now().toString(36)}-${counter}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new CasError('E_TIMEOUT', `secret ${op} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        port.postMessage({
          v: SECRET_CHANNEL_VERSION,
          kind: 'secret-request',
          id,
          op,
          ...payload,
        });
      } catch {
        pending.delete(id);
        clearTimeout(timer);
        reject(new CasError('E_TRANSPORT', `failed to send the secret ${op} request`));
      }
    });
  }

  return {
    encrypt(plaintext: string): Promise<string> {
      return request(SECRET_ENCRYPT_OP, { plaintext });
    },
    decrypt(ciphertext: string): Promise<string> {
      return request(SECRET_DECRYPT_OP, { ciphertext });
    },
    close(): void {
      if (closed) {
        return;
      }
      closed = true;
      port.off('message', listener);
      for (const entry of pending.values()) {
        if (entry.timer !== undefined) {
          clearTimeout(entry.timer);
        }
        entry.reject(new CasError('E_TRANSPORT', 'secret channel closed'));
      }
      pending.clear();
      port.close();
    },
  };
}

/** Structural lookups so the resolver stays testable with fakes. */
export interface CredentialLookup {
  get(credentialId: string): CredentialRecord | null;
  touchLastUsed(credentialId: string, at?: number): void;
}

export interface SecretBlobLookup {
  get(ref: string): string | null;
}

/**
 * SecretResolverPort over the channel: credentialId → metadata lookup →
 * ciphertext from SQLite → decrypt in main → plaintext (transient). Marks
 * the credential as recently used. Missing metadata/blob are typed domain
 * errors; channel failures propagate as CasError (E_TIMEOUT/E_TRANSPORT).
 */
export function createSecretResolver(
  channel: SecretChannel,
  credentials: CredentialLookup,
  secrets: SecretBlobLookup,
): SecretResolverPort {
  return {
    async resolveSecret(credentialId: string): Promise<string> {
      const record = credentials.get(credentialId);
      if (record === null) {
        throw new DomainError('VALIDATION', `credential "${credentialId}" not found`);
      }
      const ciphertext = secrets.get(record.secretRef);
      if (ciphertext === null) {
        throw new DomainError('INTERNAL', `credential "${credentialId}" has no stored secret`);
      }
      const plaintext = await channel.decrypt(ciphertext);
      credentials.touchLastUsed(credentialId);
      return plaintext;
    },
  };
}