import { z } from 'zod';

/**
 * Entity identifiers (ADR-017, MODELO-DATOS.md conventions): ULID-style
 * strings with a type prefix — `<prefix>_<26 Crockford base32 chars>`, where
 * the first 10 chars encode a 48-bit millisecond timestamp (time-sortable)
 * and the remaining 16 chars encode 80 bits of randomness.
 *
 * No imports: randomness comes from the global WebCrypto API
 * (`globalThis.crypto.getRandomValues`), available in Node >= 19 and all
 * supported browsers, so @cas/protocol stays dependency-free (zod only).
 */

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ENCODED_LENGTH = 26;
const TIME_LENGTH = 10;
const RANDOM_LENGTH = ENCODED_LENGTH - TIME_LENGTH;

export const ENTITY_ID_PATTERN = /^[a-z][a-z0-9]*_[0-9A-HJKMNP-TV-Z]{26}$/;

export const entityIdSchema = z
  .string()
  .min(2)
  .max(64)
  .regex(ENTITY_ID_PATTERN, 'expected <prefix>_<26-char Crockford base32 ULID>');

/** Known entity prefixes (more arrive with later stages). */
export const ENTITY_PREFIXES = [
  'thr',
  'msg',
  'run',
  'stp',
  'prv',
  'cred',
  'sec',
  'agt',
  'prj',
  'fld',
  'mem',
  'cmp',
  'doc',
  'tcl',
  'apr',
  'jrn',
  'rul',
  'chk',
  'ent',
  'art',
  'pln',
  'att',
  'pin',
  'pfl',
] as const;
export type EntityPrefix = (typeof ENTITY_PREFIXES)[number];

function randomChars(length: number): string {
  const bytes = new Uint8Array(length);
  const webCrypto = globalThis.crypto;
  if (webCrypto !== undefined && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
  } else {
    // Fallback for exotic runtimes without WebCrypto; identifiers are not
    // security-sensitive (they are not secrets), so Math.random is acceptable.
    for (let index = 0; index < length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let index = 0; index < length; index += 1) {
    const byte = bytes[index] ?? 0;
    out += CROCKFORD_ALPHABET[byte & 0x1f];
  }
  return out;
}

function encodeTime(milliseconds: number): string {
  let value = milliseconds;
  let out = '';
  for (let index = 0; index < TIME_LENGTH; index += 1) {
    out = CROCKFORD_ALPHABET[value % 32] + out;
    value = Math.floor(value / 32);
  }
  return out;
}

/**
 * Creates a new prefixed entity identifier. Identifiers are unique within
 * the process; the embedded timestamp makes them sortable by creation time.
 */
export function newEntityId(prefix: EntityPrefix, now: number = Date.now()): string {
  if (!ENTITY_PREFIXES.includes(prefix)) {
    throw new Error(`unknown entity prefix: ${prefix}`);
  }
  const time = encodeTime(Math.max(0, Math.floor(now)));
  return `${prefix}_${time}${randomChars(RANDOM_LENGTH)}`;
}

/** Validates a prefixed entity identifier against the ULID shape. */
export function isEntityId(value: string, prefix?: EntityPrefix): boolean {
  if (!ENTITY_ID_PATTERN.test(value)) {
    return false;
  }
  if (prefix === undefined) {
    return true;
  }
  return value.startsWith(`${prefix}_`);
}