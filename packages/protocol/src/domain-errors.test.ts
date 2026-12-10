import { describe, expect, it } from 'vitest';
import {
  DomainError,
  domainCodeFromCoreKind,
  domainErrorCodeSchema,
  domainErrorDtoSchema,
  isDomainError,
  isRetryableDomainCode,
  toDomainError,
} from './domain-errors';

describe('domain errors', () => {
  it('carries code, message and retryable flag', () => {
    const error = new DomainError('AUTH_INVALID', 'key rejected', { retryable: false });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DomainError');
    expect(error.code).toBe('AUTH_INVALID');
    expect(error.retryable).toBe(false);
    expect(error.toJSON()).toEqual({ code: 'AUTH_INVALID', message: 'key rejected', retryable: false });
  });

  it('defaults retryable from the code taxonomy', () => {
    expect(new DomainError('RATE_LIMITED', 'slow down').retryable).toBe(true);
    expect(new DomainError('RATE_LIMITED', 'slow down', { retryAfterMs: 1500 }).retryAfterMs).toBe(1500);
    expect(new DomainError('CONTEXT_OVERFLOW', 'no room').retryable).toBe(false);
    expect(isRetryableDomainCode('CONNECTIVITY')).toBe(true);
    expect(isRetryableDomainCode('INVALID_REQUEST')).toBe(false);
  });

  it('validates codes against the contract taxonomy', () => {
    expect(domainErrorCodeSchema.safeParse('CONTEXT_OVERFLOW').success).toBe(true);
    expect(domainErrorCodeSchema.safeParse('AUTH_INVALID').success).toBe(true);
    expect(domainErrorCodeSchema.safeParse('E_INTERNAL').success).toBe(false);
    expect(domainErrorCodeSchema.safeParse('NOPE').success).toBe(false);
  });

  it('maps core InferenceErrorKind values (ported errors.ts semantics)', () => {
    expect(domainCodeFromCoreKind('context_overflow')).toBe('CONTEXT_OVERFLOW');
    expect(domainCodeFromCoreKind('rate_limit')).toBe('RATE_LIMITED');
    expect(domainCodeFromCoreKind('auth')).toBe('AUTH_INVALID');
    expect(domainCodeFromCoreKind('network')).toBe('CONNECTIVITY');
    expect(domainCodeFromCoreKind('memory')).toBe('ENGINE_OUT_OF_MEMORY');
    expect(domainCodeFromCoreKind('unknown')).toBe('INTERNAL');
  });

  it('normalizes unknown thrown values', () => {
    expect(toDomainError(new DomainError('TIMEOUT', 't')).code).toBe('TIMEOUT');
    expect(toDomainError(new Error('boom')).code).toBe('INTERNAL');
    expect(toDomainError('boom').message).toBe('boom');
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(toDomainError(abort).code).toBe('CANCELLED');
  });

  it('isDomainError narrows correctly', () => {
    expect(isDomainError(new DomainError('INTERNAL', 'x'))).toBe(true);
    expect(isDomainError(new Error('x'))).toBe(false);
  });

  it('round-trips through the DTO schema', () => {
    const error = new DomainError('RATE_LIMITED', 'slow', { retryAfterMs: 250, details: { provider: 'x' } });
    const dto = error.toJSON();
    expect(domainErrorDtoSchema.safeParse(dto).success).toBe(true);
    expect(domainErrorDtoSchema.safeParse({ code: 'NOPE', message: 'x', retryable: false }).success).toBe(false);
  });
});