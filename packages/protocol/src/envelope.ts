import { z, ZodError } from 'zod';
import { isCasError, type CasErrorCode } from './errors';
import { DomainError, domainErrorDtoSchema, type DomainErrorCode } from './domain-errors';

export const ENVELOPE_VERSION = 1 as const;

export const casErrorCodeSchema = z.enum([
  'E_VALIDATION',
  'E_METHOD_NOT_FOUND',
  'E_TRANSPORT',
  'E_TIMEOUT',
  'E_ABORTED',
  'E_INTERNAL',
]);

const versionSchema = z.literal(ENVELOPE_VERSION);

export const requestIdSchema = z.string().min(1).max(128);

export const requestEnvelopeSchema = z.object({
  v: versionSchema,
  kind: z.literal('request'),
  id: requestIdSchema,
  method: z.string().min(1).max(128),
  params: z.unknown().optional(),
});

export const errorPayloadSchema = z.object({
  code: casErrorCodeSchema,
  message: z.string(),
  details: z.unknown().optional(),
  /**
   * Domain taxonomy carried alongside the transport code (R1-D1): when a
   * handler fails with a `DomainError`, the wire error keeps the E_* code for
   * R0-compatible clients and adds the domain code/message so the UI can act
   * per code (AUTH → configuration, RATE_LIMITED → retryAfter, ...).
   * Optional in v:1: additive and backwards compatible.
   */
  domain: domainErrorDtoSchema.optional(),
});

export const responseOkSchema = z.object({
  v: versionSchema,
  kind: z.literal('response'),
  id: requestIdSchema,
  ok: z.literal(true),
  result: z.unknown().optional(),
});

export const responseErrorSchema = z.object({
  v: versionSchema,
  kind: z.literal('response'),
  id: requestIdSchema,
  ok: z.literal(false),
  error: errorPayloadSchema,
});

export const responseEnvelopeSchema = z.discriminatedUnion('ok', [responseOkSchema, responseErrorSchema]);

export const eventEnvelopeSchema = z.object({
  v: versionSchema,
  kind: z.literal('event'),
  event: z.string().min(1).max(128),
  /**
   * Monotonic per-topic sequence number (CONTRATOS-TECNICOS §2/§9, R1-D2).
   * Optional in v:1 for backwards compatibility with R0 emitters; clients
   * use it to detect gaps and resynchronize with the topic snapshot.
   */
  seq: z.number().int().nonnegative().optional(),
  payload: z.unknown().optional(),
});

export const studioEnvelopeSchema = z.discriminatedUnion('kind', [
  requestEnvelopeSchema,
  responseEnvelopeSchema,
  eventEnvelopeSchema,
]);

export type StudioEnvelope = z.infer<typeof studioEnvelopeSchema>;
export type RequestEnvelope = z.infer<typeof requestEnvelopeSchema>;
export type ResponseEnvelope = z.infer<typeof responseEnvelopeSchema>;
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type CasErrorPayload = z.infer<typeof errorPayloadSchema>;

export function parseEnvelope(data: unknown): StudioEnvelope {
  return studioEnvelopeSchema.parse(data);
}

export function safeParseEnvelope(data: unknown): StudioEnvelope | null {
  const result = studioEnvelopeSchema.safeParse(data);
  return result.success ? result.data : null;
}

/**
 * Maps a thrown value into the wire error payload (R1-D1). CasError keeps its
 * shape; DomainError keeps the transport code mapping AND the full domain DTO
 * (`domain`) so clients can act per domain code; ZodError becomes a validation
 * summary; anything else becomes E_INTERNAL without losing the message.
 */
const DOMAIN_TO_CAS_CODE: Record<DomainErrorCode, CasErrorCode> = {
  CONTEXT_OVERFLOW: 'E_INTERNAL',
  ENGINE_OUT_OF_MEMORY: 'E_INTERNAL',
  AUTH_INVALID: 'E_INTERNAL',
  AUTH_EXPIRED: 'E_INTERNAL',
  RATE_LIMITED: 'E_INTERNAL',
  CONNECTIVITY: 'E_INTERNAL',
  PROVIDER_UNAVAILABLE: 'E_INTERNAL',
  INVALID_REQUEST: 'E_VALIDATION',
  CONTENT_FILTERED: 'E_INTERNAL',
  PERMISSION_DENIED: 'E_INTERNAL',
  APPROVAL_REJECTED: 'E_INTERNAL',
  TOOL_FAILED: 'E_INTERNAL',
  TIMEOUT: 'E_TIMEOUT',
  CANCELLED: 'E_ABORTED',
  VALIDATION: 'E_VALIDATION',
  INTERNAL: 'E_INTERNAL',
};

export function toCasErrorPayload(error: unknown): CasErrorPayload {
  if (isCasError(error)) {
    return error.code === 'E_INTERNAL'
      ? { code: 'E_INTERNAL', message: 'Internal operation failed' }
      : error.toJSON();
  }
  if (error instanceof DomainError) {
    const payload: CasErrorPayload = {
      code: DOMAIN_TO_CAS_CODE[error.code],
      message: error.message,
      domain: error.toJSON(),
    };
    if (error.details !== undefined) {
      payload.details = error.details;
    }
    return payload;
  }
  if (error instanceof ZodError) {
    const summary = error.issues.map((issue) => issue.message).join('; ');
    return {
      code: 'E_VALIDATION',
      message: summary === '' ? 'validation failed' : summary,
      details: error.issues,
    };
  }
  return { code: 'E_INTERNAL', message: 'Internal operation failed' };
}
