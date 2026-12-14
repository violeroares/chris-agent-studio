import { DomainError, type DomainErrorCode } from '@cas/protocol';

/**
 * Error bridge (ADR-111): Pi surfaces failures as thrown errors, as an
 * `AssistantMessage` with `stopReason: 'error' | 'aborted'`, or as stream error
 * events. Each is normalised into CAS's typed `DomainError` taxonomy so the UI
 * shows the same distinct message/action per code as in 0.0.9 (CONTRATOS §8).
 *
 * The classifier is best-effort and honest: an unrecognised failure becomes
 * `INTERNAL` (never silently retried), and a transient one is only marked
 * retryable when CAS's taxonomy says so.
 */

/** The shape of a Pi assistant message that ended in failure. */
export interface PiFailedMessage {
  readonly stopReason: string;
  readonly errorMessage?: string;
}

/** Hints a provider adapter can attach to a failure. */
export interface PiErrorHints {
  readonly status?: number;
  readonly message?: string;
  readonly code?: string;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
}

function hintsFrom(error: unknown): PiErrorHints {
  const record = error as Record<string, unknown> | null;
  if (record === null || typeof record !== 'object') return {};
  return {
    ...(typeof record['status'] === 'number' ? { status: record['status'] } : {}),
    ...(typeof record['code'] === 'string' ? { code: record['code'] } : {}),
    ...(typeof record['message'] === 'string' ? { message: record['message'] } : {}),
  };
}

/** Classifies an HTTP-ish status into a domain code (null = not recognised). */
export function codeFromStatus(status: number): DomainErrorCode | null {
  if (status === 408) return 'TIMEOUT';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 401 || status === 403) return 'AUTH_INVALID';
  if (status === 400 || status === 422) return 'INVALID_REQUEST';
  if (status === 529) return 'PROVIDER_UNAVAILABLE';
  if (status >= 500) return 'PROVIDER_UNAVAILABLE';
  if (status === 404) return 'PROVIDER_UNAVAILABLE';
  return null;
}

/** Classifies a failure message's text into a domain code (null = none). */
export function codeFromMessage(message: string): DomainErrorCode | null {
  const status=/Provider HTTP (\d{3})\b/.exec(message);
  if(status)return codeFromStatus(Number(status[1]));
  const text = message.toLowerCase();
  if (text.includes('context') && (text.includes('length') || text.includes('window') || text.includes('overflow') || text.includes('token'))) {
    return 'CONTEXT_OVERFLOW';
  }
  if (text.includes('rate limit') || text.includes('too many requests') || text.includes('quota')) return 'RATE_LIMITED';
  if (text.includes('unauthorized') || text.includes('invalid api key') || text.includes('authentication') || text.includes('forbidden')) {
    return 'AUTH_INVALID';
  }
  if (text.includes('expired')) return 'AUTH_EXPIRED';
  if (text.includes('timeout') || text.includes('timed out') || text.includes('etimedout')) return 'TIMEOUT';
  if (text.includes('content filter') || text.includes('content_policy') || text.includes('safety')) return 'CONTENT_FILTERED';
  if (text.includes('econnrefused') || text.includes('enotfound') || text.includes('econnreset') || text.includes('network') || text.includes('fetch failed') || text.includes('socket')) {
    return 'CONNECTIVITY';
  }
  if (text.includes('out of memory') || text.includes('enomem')) return 'ENGINE_OUT_OF_MEMORY';
  if (text.includes('overloaded') || text.includes('unavailable') || text.includes('service')) return 'PROVIDER_UNAVAILABLE';
  return null;
}

/**
 * Normalises any Pi failure into a `DomainError`. Order of evidence: an existing
 * DomainError, an abort, an explicit status, the message text, then a network
 * guess, and finally `INTERNAL`. The original is kept as `cause`.
 */
export function mapPiError(error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'CancellationError')) {
    return new DomainError('CANCELLED', error.message, { cause: error });
  }
  const hints = hintsFrom(error);
  const message = hints.message ?? messageOf(error);
  const fromStatus = hints.status === undefined ? null : codeFromStatus(hints.status);
  const fromText = codeFromMessage(message);
  const code = fromStatus ?? fromText ?? (error instanceof Error && error.name === 'TypeError' ? 'CONNECTIVITY' : 'INTERNAL');
  return new DomainError(code, message === '' ? 'the provider request failed' : message, { cause: error });
}

/**
 * Normalises a failed Pi assistant message (`stopReason: 'error' | 'aborted'`)
 * into a `DomainError`. An aborted turn is a cancellation; an errored turn is
 * classified from its message.
 */
export function mapPiStopReason(message: PiFailedMessage): DomainError {
  if (message.stopReason === 'aborted') {
    return new DomainError('CANCELLED', message.errorMessage ?? 'the run was cancelled');
  }
  const classified = mapPiError(new Error(message.errorMessage ?? 'the provider request failed'));
  return classified;
}
