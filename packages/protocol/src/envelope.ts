import { z } from 'zod';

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
