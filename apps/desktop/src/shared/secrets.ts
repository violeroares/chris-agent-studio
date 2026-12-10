/**
 * Private main ↔ Core Host secret channel (R1-D7).
 *
 * The renderer never sees this channel: main sends an extra MessagePort in the
 * Core Host `attach` message and the Core Host uses it to ask main's
 * SecretBroker to encrypt/decrypt credential material with `safeStorage`.
 * Plaintext keys only exist transiently in main (for the DPAPI call) and in
 * the Core Host (handed to the provider adapter); they are never persisted,
 * logged or forwarded to the renderer.
 *
 * Shape precedent: R0's `CoreHostControlMessage` (shared/ports.ts) is a plain
 * interface for intra-app control traffic; this channel stays inside
 * apps/desktop, so it is not part of the public @cas/protocol surface that
 * the renderer bundles. Both sides validate defensively at runtime.
 */

export const SECRET_ENCRYPT_OP = 'secret.encrypt';
export const SECRET_DECRYPT_OP = 'secret.decrypt';
export type SecretOp = typeof SECRET_ENCRYPT_OP | typeof SECRET_DECRYPT_OP;

export const SECRET_CHANNEL_VERSION = 1;

/** Minimal port shape shared by main (MessagePortMain) and the Core Host. */
export interface SecretPort {
  postMessage(message: unknown, transfer?: object[]): void;
  start(): void;
  close(): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  off(event: 'message', listener: (event: { data: unknown }) => void): void;
}

export interface SecretEncryptRequest {
  readonly v: number;
  readonly kind: 'secret-request';
  readonly id: string;
  readonly op: typeof SECRET_ENCRYPT_OP;
  readonly plaintext: string;
}

export interface SecretDecryptRequest {
  readonly v: number;
  readonly kind: 'secret-request';
  readonly id: string;
  readonly op: typeof SECRET_DECRYPT_OP;
  readonly ciphertext: string;
}

export type SecretChannelRequest = SecretEncryptRequest | SecretDecryptRequest;

export interface SecretChannelSuccess {
  readonly v: number;
  readonly kind: 'secret-response';
  readonly id: string;
  readonly ok: true;
  /** Ciphertext (encrypt) or plaintext (decrypt); never logged by either side. */
  readonly value: string;
}

export interface SecretChannelFailure {
  readonly v: number;
  readonly kind: 'secret-response';
  readonly id: string;
  readonly ok: false;
  /** Fixed, secret-free message (the broker never interpolates raw errors). */
  readonly message: string;
}

export type SecretChannelResponse = SecretChannelSuccess | SecretChannelFailure;

/** The Core Host side of the channel, consumed by the provider registry. */
export interface SecretChannel {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
  close(): void;
}