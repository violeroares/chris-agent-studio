import { DomainError, domainCodeFromCoreKind } from '@cas/protocol';
import type { CoreInferenceErrorKind, DomainErrorOptions } from '@cas/protocol';
import { MAX_TEXT_READ_CHARS } from './http';

/**
 * Error sanitization limits (R1-UX.1 audit P1: "Los errores de proveedor
 * pueden devolver y persistir material sensible"). Remote HTTP bodies and SSE
 * error texts are never published: they are read with a hard cap, classified
 * locally, and replaced by CAS-generated messages before reaching DTOs,
 * events, SQLite or logs.
 */

/** Hard cap for the remote detail used only for local classification. */
export const MAX_ERROR_DETAIL_CHARS = MAX_TEXT_READ_CHARS;

/**
 * HTTP status classification ported verbatim from the experimental core's
 * `classifyHttpStatus` (adapters/openai-compatible.ts). Audit §6 uses that
 * function and its tests as the specification:
 * 401/403 → auth; 429 → rate_limit; 400/413 whose detail mentions
 * context/token/maximum length/too large → context_overflow; otherwise unknown.
 */
export function classifyHttpStatus(status: number, detail: string): CoreInferenceErrorKind {
  if (status === 401 || status === 403) {
    return 'auth';
  }
  if (status === 429) {
    return 'rate_limit';
  }
  if (status === 400 || status === 413) {
    const lower = detail.toLowerCase();
    if (
      lower.includes('context') ||
      lower.includes('token') ||
      lower.includes('maximum length') ||
      lower.includes('too large')
    ) {
      return 'context_overflow';
    }
  }
  return 'unknown';
}

/**
 * CAS-generated message for a failed HTTP response. The classification comes
 * from the (bounded) remote detail, but the message itself never contains any
 * remote material (R1-UX.1 audit P1: "mensajes seguros generados por CAS").
 */
export function httpStatusMessage(status: number, kind: CoreInferenceErrorKind): string {
  switch (kind) {
    case 'auth':
      return `HTTP ${String(status)}: authentication failed`;
    case 'rate_limit':
      return `HTTP ${String(status)}: rate limited by the provider`;
    case 'context_overflow':
      return `HTTP ${String(status)}: context window exceeded`;
    default:
      return `HTTP ${String(status)}: request failed`;
  }
}

/**
 * Builds the DomainError for a failed HTTP response: the remote detail is
 * used only for local classification (capped), and the published message is
 * CAS-generated. The raw body never reaches DTOs, events, SQLite or logs.
 */
const RESOURCES = /out of (?:\w+ )?memory|(?:ram|memory|vram) (?:is )?low|insufficient (?:system )?(?:memory|vram|ram)|not enough (?:memory|vram|ram)|requires more system memory|failed to allocate|resident-budget/i;

/** Whether the provider says the machine has no room for the request: trying again does not help. */
export function reportsNoResources(detail: string): boolean {
  return RESOURCES.test(detail);
}

/**
 * A short excerpt of what a local server said, for the technical details of a stopped run. Only for
 * providers on this machine: keys, tokens, URL credentials, addresses and user paths are removed.
 */
export function redactProviderDetail(detail: string): string {
  let text = detail;
  try {
    const body = JSON.parse(detail) as { error?: unknown; message?: unknown };
    const error = body.error;
    const message = typeof error === 'string' ? error : typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : body.message;
    if (typeof message === 'string') text = message;
  } catch {
    // Not JSON: the text itself.
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/\bbearer\s+\S+/gi, 'bearer [redacted]')
    .replace(/\b(authorization[=:]|api[-_]?key[=:]?|token[=:])\s*(?!bearer\b)\S+/gi, '$1 [redacted]')
    .replace(/\bsk-[\w-]+/g, '[redacted]')
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//[redacted]@')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[redacted]')
    .replace(/([a-z]:[\\/]users[\\/])[^\\/\s"']+/gi, '$1[user]')
    .replace(/[A-Za-z0-9_+=-]{32,}/g, '[redacted]')
    .trim()
    .slice(0, 140);
}

export function httpStatusError(
  status: number,
  detail: string,
  retryAfterMs?: number,
  /** Only for a provider on this machine. */
  publishDetail = false,
): DomainError {
  const kind = classifyHttpStatus(status, detail.slice(0, MAX_ERROR_DETAIL_CHARS));
  const code = domainCodeFromCoreKind(kind);
  const message = httpStatusMessage(status, kind);
  const providerDetail = publishDetail ? redactProviderDetail(detail) : '';
  const details = { status, ...(providerDetail === '' ? {} : { providerDetail }) };
  if (status !== 429 && kind !== 'context_overflow' && reportsNoResources(detail)) {
    return new DomainError('ENGINE_OUT_OF_MEMORY', `HTTP ${String(status)}: the provider reports it has not enough memory`, {
      retryable: false,
      details,
    });
  }
  const options: DomainErrorOptions =
    retryAfterMs !== undefined ? { details, retryAfterMs } : { details };
  return new DomainError(code, message, options);
}

// Exception messages and causes belong to the transport and can contain secrets.
export function transportError(error: unknown): DomainError {
  // Node's own limits on a silent response are deadlines, not a failure to connect.
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (cause === 'UND_ERR_HEADERS_TIMEOUT' || cause === 'UND_ERR_BODY_TIMEOUT') {
    return new DomainError('TIMEOUT', 'provider did not answer within the transport deadline', { retryable: true });
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'CancellationError')) {
    return new DomainError('CANCELLED', 'request cancelled', { retryable: false });
  }
  if (error instanceof DomainError) {
    return new DomainError(error.code, 'provider transport failed', { retryable: error.retryable });
  }
  return new DomainError('CONNECTIVITY', 'connection to the provider failed', { retryable: true });
}

/**
 * Reads an error body as text without ever throwing, capped to the
 * classification limit. The result is used ONLY for local classification
 * (httpStatusError / healthCheck message selection); callers must never
 * publish it (R1-UX.1 audit P1: "Limitar cuánto se lee").
 */
export async function safeText(response: { text(): Promise<string> }): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, MAX_ERROR_DETAIL_CHARS);
  } catch {
    return '';
  }
}

/** Parses a `retry-after` header (seconds) into milliseconds; NaN/non-numeric → undefined. */
export function parseRetryAfterMs(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return Math.round(seconds * 1000);
}

/** Message context: failed HTTP response body vs in-stream SSE error object. */
export type ProtocolErrorContext = 'response' | 'stream';

/**
 * Classifies a provider error object (HTTP JSON body or in-stream SSE error)
 * by its protocol `code`/`type` fields ONLY (R1-UX.1 audit P1: the remote
 * `message` text is never read or published; audit P2: "tipar los errores SSE
 * compatibles" — an error object without `choices`/`usage` used to be ignored
 * and the stream could end in an empty success after `[DONE]`). The published
 * message is CAS-generated and bounded; unclassified shapes map to a transient
 * provider failure.
 */
export function mapProtocolError(
  code: unknown,
  type: unknown,
  context: ProtocolErrorContext,
  /** The server's own words; only passed for a provider on this machine. */
  detail = '',
): DomainError {
  const normalized = `${typeof code === 'string' ? code.toLowerCase() : ''} ${
    typeof type === 'string' ? type.toLowerCase() : ''
  }`;
  const prefix = context === 'response' ? 'response error' : 'stream error';
  const providerDetail = redactProviderDetail(detail);
  const details = providerDetail === '' ? {} : { details: { providerDetail } };
  if (reportsNoResources(detail)) {
    return new DomainError('ENGINE_OUT_OF_MEMORY', `${prefix}: the provider reports it has not enough memory`, { retryable: false, ...details });
  }
  if (normalized.includes('rate_limit') || normalized.includes('quota')) {
    return new DomainError('RATE_LIMITED', `${prefix}: rate limited by the provider`, {
      retryable: true,
    });
  }
  if (normalized.includes('authentication') || normalized.includes('auth')) {
    return new DomainError('AUTH_INVALID', `${prefix}: authentication failed`, {
      retryable: false,
    });
  }
  if (normalized.includes('invalid_request')) {
    return new DomainError('INVALID_REQUEST', `${prefix}: invalid request`, {
      retryable: false,
    });
  }
  // server_error, overloaded_error, api_error and unknown shapes are transient.
  return new DomainError('PROVIDER_UNAVAILABLE', `${prefix}: provider failure`, {
    retryable: true,
    ...details,
  });
}