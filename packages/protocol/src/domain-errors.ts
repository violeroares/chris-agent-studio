import { z } from 'zod';

/**
 * Domain error taxonomy (CONTRATOS-TECNICOS.md §8), adapted from the
 * experimental core's `InferenceErrorKind` (audit AUDITORIA-NUCLEO-E4-E5
 * §4.6/§6: "errors.ts — Adaptar: mapear a CasErrorCode; conservar kind").
 *
 * Naming reconciliation (R1-D1): R0 defined `CasErrorCode` for transport
 * errors (`E_*` in errors.ts/envelope.ts). The domain taxonomy is additive
 * here as `DomainErrorCode` so no working R0 mechanism is replaced.
 */

export const DOMAIN_ERROR_CODES = [
  'CONTEXT_OVERFLOW',
  'ENGINE_OUT_OF_MEMORY',
  'AUTH_INVALID',
  'AUTH_EXPIRED',
  'RATE_LIMITED',
  'CONNECTIVITY',
  'PROVIDER_UNAVAILABLE',
  'INVALID_REQUEST',
  'CONTENT_FILTERED',
  'PERMISSION_DENIED',
  'APPROVAL_REJECTED',
  'TOOL_FAILED',
  'TIMEOUT',
  'CANCELLED',
  'VALIDATION',
  'INTERNAL',
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

export const domainErrorCodeSchema = z.enum(DOMAIN_ERROR_CODES);

/** Codes where an automatic retry may make sense (runtime decides policy). */
export const RETRYABLE_DOMAIN_ERROR_CODES: readonly DomainErrorCode[] = [
  'RATE_LIMITED',
  'CONNECTIVITY',
  'PROVIDER_UNAVAILABLE',
  'TIMEOUT',
];

export function isRetryableDomainCode(code: DomainErrorCode): boolean {
  return RETRYABLE_DOMAIN_ERROR_CODES.includes(code);
}

export const domainErrorDtoSchema = z.object({
  code: domainErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
  retryAfterMs: z.number().int().nonnegative().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type DomainErrorDTO = z.infer<typeof domainErrorDtoSchema>;

export interface DomainErrorOptions {
  readonly retryable?: boolean;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;
}

/**
 * Typed domain error carrying the taxonomy code. Adapters classify HTTP /
 * engine failures into this shape; the UI shows a distinct message and
 * action per code (CONTRATOS-TECNICOS.md §8).
 */
export class DomainError extends Error {
  override readonly name = 'DomainError';
  readonly code: DomainErrorCode;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, options: DomainErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.code = code;
    this.retryable = options.retryable ?? isRetryableDomainCode(code);
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  toJSON(): DomainErrorDTO {
    const base: DomainErrorDTO = {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.retryAfterMs !== undefined) {
      base.retryAfterMs = this.retryAfterMs;
    }
    if (this.details !== undefined) {
      base.details = this.details;
    }
    return base;
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError;
}

/**
 * Mapping from the experimental core's `InferenceErrorKind`
 * (src/errors.ts, ported semantics) to the domain taxonomy. Only
 * `context_overflow` enables structured context recovery (R2); the rest are
 * ordinary failures.
 */
export type CoreInferenceErrorKind =
  | 'context_overflow'
  | 'rate_limit'
  | 'auth'
  | 'network'
  | 'memory'
  | 'unknown';

const CORE_KIND_TO_DOMAIN: Record<CoreInferenceErrorKind, DomainErrorCode> = {
  context_overflow: 'CONTEXT_OVERFLOW',
  rate_limit: 'RATE_LIMITED',
  auth: 'AUTH_INVALID',
  network: 'CONNECTIVITY',
  memory: 'ENGINE_OUT_OF_MEMORY',
  unknown: 'INTERNAL',
};

export function domainCodeFromCoreKind(kind: CoreInferenceErrorKind): DomainErrorCode {
  return CORE_KIND_TO_DOMAIN[kind];
}

/** Normalizes any thrown value into a DomainError (never loses the message). */
export function toDomainError(error: unknown): DomainError {
  if (error instanceof DomainError) {
    return error;
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'CancellationError') {
      return new DomainError('CANCELLED', error.message, { cause: error });
    }
    return new DomainError('INTERNAL', error.message, { cause: error });
  }
  return new DomainError('INTERNAL', String(error));
}