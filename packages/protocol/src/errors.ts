import { ZodError } from 'zod';

export const CAS_ERROR_CODES = [
  'E_VALIDATION',
  'E_METHOD_NOT_FOUND',
  'E_TRANSPORT',
  'E_TIMEOUT',
  'E_ABORTED',
  'E_INTERNAL',
] as const;

export type CasErrorCode = (typeof CAS_ERROR_CODES)[number];

export interface CasErrorDetails {
  readonly code: CasErrorCode;
  readonly message: string;
  readonly details?: unknown;
}

export class CasError extends Error {
  override readonly name = 'CasError';
  readonly code: CasErrorCode;
  readonly details?: unknown;

  constructor(code: CasErrorCode, message: string, details?: unknown) {
    super(message);
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }

  toJSON(): CasErrorDetails {
    const base: CasErrorDetails = { code: this.code, message: this.message };
    return this.details === undefined ? base : { ...base, details: this.details };
  }
}

export function isCasError(value: unknown): value is CasError {
  return value instanceof CasError;
}

export function toCasError(error: unknown): CasError {
  if (error instanceof CasError) {
    return error;
  }
  if (error instanceof ZodError) {
    const summary = error.issues.map((issue) => issue.message).join('; ');
    return new CasError('E_VALIDATION', summary === '' ? 'validation failed' : summary, error.issues);
  }
  if (error instanceof Error) {
    return new CasError('E_INTERNAL', error.message);
  }
  return new CasError('E_INTERNAL', String(error));
}
