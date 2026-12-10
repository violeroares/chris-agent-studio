import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import {
  MAX_ERROR_DETAIL_CHARS,
  classifyHttpStatus,
  httpStatusError,
  mapProtocolError,
  parseRetryAfterMs,
  safeText,
  transportError,
} from './errors';

describe('classifyHttpStatus (core parity: adapters/openai-compatible.ts)', () => {
  it('maps 401/403 to auth', () => {
    expect(classifyHttpStatus(401, 'unauthorized')).toBe('auth');
    expect(classifyHttpStatus(403, 'forbidden')).toBe('auth');
  });

  it('maps 429 to rate_limit', () => {
    expect(classifyHttpStatus(429, 'too many requests')).toBe('rate_limit');
  });

  it('maps 400/413 with context keywords to context_overflow', () => {
    expect(classifyHttpStatus(400, 'This model context length exceeded')).toBe('context_overflow');
    expect(classifyHttpStatus(400, 'maximum context tokens reached')).toBe('context_overflow');
    expect(classifyHttpStatus(413, 'payload maximum length exceeded')).toBe('context_overflow');
    expect(classifyHttpStatus(400, 'request entity TOO LARGE')).toBe('context_overflow');
  });

  it('keeps 400/413 without keywords as unknown', () => {
    expect(classifyHttpStatus(400, 'bad request')).toBe('unknown');
    expect(classifyHttpStatus(413, 'payload too big for proxy')).toBe('unknown');
  });

  it('maps other statuses to unknown', () => {
    expect(classifyHttpStatus(500, 'server error')).toBe('unknown');
    expect(classifyHttpStatus(503, 'unavailable')).toBe('unknown');
  });
});

describe('httpStatusError (R1-UX.1 audit P1: safe CAS messages)', () => {
  it('builds a typed error with a CAS-generated message, never the remote detail', () => {
    const error = httpStatusError(429, 'CAS_SECRET_MARKER: rate limited');
    expect(error).toBeInstanceOf(DomainError);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toBe('HTTP 429: rate limited by the provider');
    expect(error.message).not.toContain('CAS_SECRET_MARKER');
    expect(error.retryable).toBe(true);
    expect(error.details?.status).toBe(429);
  });

  it('uses a generic safe message for unclassified statuses', () => {
    expect(httpStatusError(503, '').message).toBe('HTTP 503: request failed');
    expect(httpStatusError(500, 'internal boom detail').message).toBe('HTTP 500: request failed');
  });

  it('classifies context overflow from the bounded detail without publishing it', () => {
    const error = httpStatusError(400, 'maximum context tokens exceeded');
    expect(error.code).toBe('CONTEXT_OVERFLOW');
    expect(error.message).toBe('HTTP 400: context window exceeded');
    expect(error.message).not.toContain('maximum context tokens');
  });

  it('propagates retryAfterMs', () => {
    expect(httpStatusError(429, 'slow down', 1500).retryAfterMs).toBe(1500);
  });

  it('maps auth failures as non-retryable', () => {
    const error = httpStatusError(401, 'invalid key');
    expect(error.code).toBe('AUTH_INVALID');
    expect(error.retryable).toBe(false);
  });
});

describe('transportError', () => {
  it('does not publish exceptions, including typed ones, or their causes', () => {
    const marker = 'CAS_FAKE_EXCEPTION_MARKER';
    const abort = new Error(marker);
    abort.name = 'AbortError';
    const errors = [abort, new Error(marker), marker, new DomainError('CONTEXT_OVERFLOW', marker, { details: { marker } })];
    expect(errors.map((error) => transportError(error).code)).toEqual(['CANCELLED', 'CONNECTIVITY', 'CONNECTIVITY', 'CONTEXT_OVERFLOW']);
    for (const error of errors.map(transportError)) {
      expect(JSON.stringify(error.toJSON())).not.toContain(marker);
      expect(error.cause).toBeUndefined();
    }
  });
});

describe('safeText (R1-UX.1 audit P1: bounded reads)', () => {
  it('returns the body text', async () => {
    expect(await safeText({ text: async () => 'body' })).toBe('body');
  });

  it('returns empty string when reading the body fails', async () => {
    expect(await safeText({ text: async () => Promise.reject(new Error('unreadable')) })).toBe('');
  });

  it('caps the returned text to the classification limit', async () => {
    const body = 'y'.repeat(MAX_ERROR_DETAIL_CHARS * 3);
    const text = await safeText({ text: async () => body });
    expect(text).toHaveLength(MAX_ERROR_DETAIL_CHARS);
  });
});

describe('parseRetryAfterMs', () => {
  it('converts seconds to milliseconds', () => {
    expect(parseRetryAfterMs('3')).toBe(3000);
    expect(parseRetryAfterMs('0.5')).toBe(500);
  });

  it('returns undefined for missing or invalid values', () => {
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
    expect(parseRetryAfterMs('soon')).toBeUndefined();
    expect(parseRetryAfterMs('-1')).toBeUndefined();
  });
});

describe('mapProtocolError (R1-UX.1 audit P2: typed compatible SSE errors)', () => {
  it('classifies rate-limit codes and quota shapes', () => {
    expect(mapProtocolError('rate_limit_exceeded', undefined, 'stream').code).toBe('RATE_LIMITED');
    expect(mapProtocolError(undefined, 'rate_limit_error', 'stream').code).toBe('RATE_LIMITED');
    expect(mapProtocolError('insufficient_quota', undefined, 'response').code).toBe('RATE_LIMITED');
    expect(mapProtocolError('rate_limit_exceeded', undefined, 'stream').retryable).toBe(true);
  });

  it('classifies auth and invalid-request shapes as non-retryable', () => {
    const auth = mapProtocolError(undefined, 'authentication_error', 'stream');
    expect(auth.code).toBe('AUTH_INVALID');
    expect(auth.retryable).toBe(false);
    const invalid = mapProtocolError('invalid_request_error', undefined, 'stream');
    expect(invalid.code).toBe('INVALID_REQUEST');
    expect(invalid.retryable).toBe(false);
  });

  it('maps unknown and server shapes to a transient provider failure', () => {
    const error = mapProtocolError('server_error', undefined, 'response');
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.retryable).toBe(true);
    expect(error.message).toBe('response error: provider failure');
    expect(mapProtocolError(undefined, 'overloaded_error', 'stream').message).toBe(
      'stream error: provider failure',
    );
    expect(mapProtocolError(undefined, undefined, 'stream').code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('never publishes remote material: the message is CAS-generated', () => {
    const error = mapProtocolError('CAS_SECRET_MARKER_code', undefined, 'stream');
    expect(error.message).not.toContain('CAS_SECRET_MARKER');
    expect(error.message.length).toBeLessThanOrEqual(200);
  });
});