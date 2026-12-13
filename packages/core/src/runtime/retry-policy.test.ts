import { describe, expect, it } from 'vitest';
import { DomainError, type DomainErrorCode } from '@cas/protocol';
import { decideRetry, MAX_RETRIES, MAX_RETRY_AFTER_MS } from './retry-policy';

const none = { retries: 0, timeouts: 0 };
const middle = (): number => 0.5;
const error = (code: DomainErrorCode, options = {}) => new DomainError(code, 'x', options);

describe('decideRetry', () => {
  it('waits 2, 8 and 20 seconds and then gives up after three retries', () => {
    const waits = [0, 1, 2].map((retries) => decideRetry(error('CONNECTIVITY'), { retries, timeouts: 0 }, middle));
    expect(waits).toEqual([2_000, 8_000, 20_000].map((delayMs) => ({ kind: 'retry', delayMs })));
    expect(decideRetry(error('CONNECTIVITY'), { retries: MAX_RETRIES, timeouts: 0 }, middle)).toEqual({
      kind: 'give_up',
      reason: 'provider_transient',
    });
  });

  it('varies each wait by at most a quarter', () => {
    expect(decideRetry(error('CONNECTIVITY'), none, () => 0)).toMatchObject({ delayMs: 1_500 });
    expect(decideRetry(error('CONNECTIVITY'), none, () => 1)).toMatchObject({ delayMs: 2_500 });
  });

  it('retries a timeout once, within the general limit', () => {
    expect(decideRetry(error('TIMEOUT'), none, middle).kind).toBe('retry');
    expect(decideRetry(error('TIMEOUT'), { retries: 1, timeouts: 1 }, middle).kind).toBe('give_up');
    expect(decideRetry(error('TIMEOUT'), { retries: MAX_RETRIES, timeouts: 0 }, middle).kind).toBe('give_up');
    // Another transient error after the timeout retry still has its own.
    expect(decideRetry(error('CONNECTIVITY'), { retries: 1, timeouts: 1 }, middle).kind).toBe('retry');
  });

  it('waits what the provider asks, up to the maximum', () => {
    const limited = (retryAfterMs: number) => decideRetry(error('RATE_LIMITED', { retryAfterMs }), none, middle);
    expect(limited(30_000)).toEqual({ kind: 'retry', delayMs: 30_000 });
    expect(limited(MAX_RETRY_AFTER_MS)).toEqual({ kind: 'retry', delayMs: MAX_RETRY_AFTER_MS });
    expect(limited(MAX_RETRY_AFTER_MS + 1)).toEqual({ kind: 'give_up', reason: 'provider_wait', retryAfterMs: MAX_RETRY_AFTER_MS + 1 });
    expect(limited(0)).toEqual({ kind: 'retry', delayMs: 2_000 });
  });

  it('does not insist when the machine has no room, and leaves the run resumable', () => {
    expect(decideRetry(error('ENGINE_OUT_OF_MEMORY'), none, middle)).toEqual({ kind: 'give_up', reason: 'engine_oom' });
  });

  it.each(['AUTH_INVALID', 'AUTH_EXPIRED', 'INVALID_REQUEST', 'CONTENT_FILTERED', 'PERMISSION_DENIED', 'CONTEXT_OVERFLOW', 'INTERNAL'] as const)(
    'never retries %s',
    (code) => {
      expect(decideRetry(error(code), none, middle)).toEqual({ kind: 'permanent' });
    },
  );

  it('does not retry an error the adapter marked as not retryable', () => {
    expect(decideRetry(error('PROVIDER_UNAVAILABLE', { retryable: false }), none, middle)).toEqual({ kind: 'permanent' });
  });

  // The HTTP adapters classify every unlisted status as INTERNAL, server failures included.
  it.each([408, 500, 502, 503, 504, 529])('retries an HTTP %i', (status) => {
    expect(decideRetry(error('INTERNAL', { details: { status } }), none, middle).kind).toBe('retry');
  });

  it.each([400, 404, 422, 501])('does not retry an HTTP %i', (status) => {
    expect(decideRetry(error('INTERNAL', { details: { status } }), none, middle)).toEqual({ kind: 'permanent' });
  });

  it('does not retry what is not a domain error', () => {
    expect(decideRetry(new Error('x'), none, middle)).toEqual({ kind: 'permanent' });
  });
});
