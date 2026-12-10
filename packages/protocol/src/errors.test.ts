import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CasError, isCasError, toCasError } from './errors';

describe('CasError', () => {
  it('carries code, message and details', () => {
    const error = new CasError('E_VALIDATION', 'bad input', { field: 'key' });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('CasError');
    expect(error.code).toBe('E_VALIDATION');
    expect(error.message).toBe('bad input');
    expect(error.toJSON()).toEqual({
      code: 'E_VALIDATION',
      message: 'bad input',
      details: { field: 'key' },
    });
  });

  it('omits details when not provided', () => {
    const error = new CasError('E_INTERNAL', 'boom');
    expect(error.toJSON()).toEqual({ code: 'E_INTERNAL', message: 'boom' });
    expect('details' in error.toJSON()).toBe(false);
  });

  it('isCasError narrows correctly', () => {
    expect(isCasError(new CasError('E_TIMEOUT', 'x'))).toBe(true);
    expect(isCasError(new Error('x'))).toBe(false);
    expect(isCasError('E_TIMEOUT')).toBe(false);
  });

  it('toCasError passes CasError through', () => {
    const original = new CasError('E_TIMEOUT', 'x');
    expect(toCasError(original)).toBe(original);
  });

  it('toCasError maps ZodError to E_VALIDATION with issues', () => {
    const schema = z.object({ key: z.enum(['a', 'b']) });
    const result = schema.safeParse({ key: 'c' });
    expect(result.success).toBe(false);
    if (result.success) {
      return;
    }
    const mapped = toCasError(result.error);
    expect(mapped.code).toBe('E_VALIDATION');
    expect(Array.isArray(mapped.details)).toBe(true);
  });

  it('toCasError maps plain errors and values to E_INTERNAL', () => {
    expect(toCasError(new Error('boom')).code).toBe('E_INTERNAL');
    expect(toCasError('boom').code).toBe('E_INTERNAL');
    expect(toCasError('boom').message).toBe('boom');
  });
});
