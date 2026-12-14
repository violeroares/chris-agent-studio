import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import { codeFromMessage, codeFromStatus, mapPiError, mapPiStopReason } from './errors';

describe('codeFromStatus', () => {
  it('maps the recognised HTTP statuses', () => {
    expect(codeFromStatus(408)).toBe('TIMEOUT');
    expect(codeFromStatus(429)).toBe('RATE_LIMITED');
    expect(codeFromStatus(401)).toBe('AUTH_INVALID');
    expect(codeFromStatus(403)).toBe('AUTH_INVALID');
    expect(codeFromStatus(400)).toBe('INVALID_REQUEST');
    expect(codeFromStatus(422)).toBe('INVALID_REQUEST');
    expect(codeFromStatus(500)).toBe('PROVIDER_UNAVAILABLE');
    expect(codeFromStatus(503)).toBe('PROVIDER_UNAVAILABLE');
    expect(codeFromStatus(529)).toBe('PROVIDER_UNAVAILABLE');
    expect(codeFromStatus(404)).toBe('PROVIDER_UNAVAILABLE');
  });

  it('returns null for an unrecognised status', () => {
    expect(codeFromStatus(418)).toBeNull();
  });
});

describe('codeFromMessage', () => {
  it('detects context overflow', () => {
    expect(codeFromMessage('the prompt is too long for the context window')).toBe('CONTEXT_OVERFLOW');
    expect(codeFromMessage('maximum context length exceeded')).toBe('CONTEXT_OVERFLOW');
  });

  it('detects rate limits and connectivity', () => {
    expect(codeFromMessage('Rate limit reached')).toBe('RATE_LIMITED');
    expect(codeFromMessage('Too many requests')).toBe('RATE_LIMITED');
    expect(codeFromMessage('fetch failed')).toBe('CONNECTIVITY');
    expect(codeFromMessage('ECONNREFUSED 127.0.0.1:8080')).toBe('CONNECTIVITY');
  });

  it('detects auth and timeout', () => {
    expect(codeFromMessage('invalid api key')).toBe('AUTH_INVALID');
    expect(codeFromMessage('request timed out')).toBe('TIMEOUT');
  });

  it('returns null when nothing matches', () => {
    expect(codeFromMessage('something went wrong')).toBeNull();
  });
});

describe('mapPiError', () => {
  it('passes an existing DomainError through unchanged', () => {
    const original = new DomainError('CONTEXT_OVERFLOW', 'too long');
    expect(mapPiError(original)).toBe(original);
  });

  it('maps an AbortError to CANCELLED', () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    const mapped = mapPiError(abort);
    expect(mapped.code).toBe('CANCELLED');
    expect(mapped.cause).toBe(abort);
  });

  it('uses an explicit status hint when present', () => {
    const error = Object.assign(new Error('http failure'), { status: 429 });
    expect(mapPiError(error).code).toBe('RATE_LIMITED');
  });

  it('falls back to the message text when there is no status', () => {
    expect(mapPiError(new Error('invalid api key')).code).toBe('AUTH_INVALID');
  });

  it('treats a TypeError as a connectivity failure', () => {
    const typeError = new TypeError('fetch failed');
    expect(mapPiError(typeError).code).toBe('CONNECTIVITY');
  });

  it('maps an unrecognised failure to INTERNAL, never retried silently', () => {
    const mapped = mapPiError(new Error('something went wrong'));
    expect(mapped.code).toBe('INTERNAL');
    expect(mapped.retryable).toBe(false);
  });

  it('produces a fallback message when the error carries none', () => {
    expect(mapPiError(new Error('')).message).toBe('the provider request failed');
  });
});

describe('mapPiStopReason', () => {
  it('maps an aborted turn to CANCELLED', () => {
    const mapped = mapPiStopReason({ stopReason: 'aborted' });
    expect(mapped.code).toBe('CANCELLED');
  });

  it('keeps the abort message when the provider supplied one', () => {
    expect(mapPiStopReason({ stopReason: 'aborted', errorMessage: 'stopped by user' }).message).toBe('stopped by user');
  });

  it('classifies an errored turn from its message', () => {
    expect(mapPiStopReason({ stopReason: 'error', errorMessage: 'rate limit reached' }).code).toBe('RATE_LIMITED');
  });
});
