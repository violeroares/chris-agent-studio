import { DomainError, type DomainErrorCode } from '@cas/protocol';

/**
 * Which failed inferences are tried again, and when (ADR-069). Independent of the provider: it
 * reads only the typed error.
 */

/** Additional attempts after the first one, for one inference. */
export const MAX_RETRIES = 3;
/** A local engine may take minutes to answer, so a timeout is retried once. */
export const MAX_TIMEOUT_RETRIES = 1;
/** Longest wait a provider may ask for before the run stops and says so. */
export const MAX_RETRY_AFTER_MS = 120_000;
const BACKOFF_MS = [2_000, 8_000, 20_000] as const;
const JITTER = 0.25;

const TRANSIENT: readonly DomainErrorCode[] = ['CONNECTIVITY', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED', 'TIMEOUT'];
/** HTTP statuses of a server that may answer the next time, which arrive classified as INTERNAL. */
const TRANSIENT_STATUSES: readonly number[] = [408, 500, 502, 503, 504, 529];

/** Retries already spent on the current inference. */
export interface RetryCount {
  readonly retries: number;
  readonly timeouts: number;
}

export type RetryDecision =
  | { readonly kind: 'retry'; readonly delayMs: number }
  | { readonly kind: 'give_up'; readonly reason: 'provider_transient' | 'provider_wait' | 'engine_oom'; readonly retryAfterMs?: number }
  | { readonly kind: 'permanent' };

function isTransient(error: DomainError): boolean {
  if (TRANSIENT.includes(error.code)) return error.retryable;
  const status = error.details?.['status'];
  return error.code === 'INTERNAL' && typeof status === 'number' && TRANSIENT_STATUSES.includes(status);
}

export function decideRetry(error: unknown, spent: RetryCount, random: () => number): RetryDecision {
  // No room on the machine: insisting only reloads a model that will not fit. The user frees it and resumes.
  if (error instanceof DomainError && error.code === 'ENGINE_OUT_OF_MEMORY') return { kind: 'give_up', reason: 'engine_oom' };
  if (!(error instanceof DomainError) || !isTransient(error)) return { kind: 'permanent' };
  const asked = error.retryAfterMs ?? 0;
  if (asked > MAX_RETRY_AFTER_MS) return { kind: 'give_up', reason: 'provider_wait', retryAfterMs: asked };
  if (spent.retries >= MAX_RETRIES || (error.code === 'TIMEOUT' && spent.timeouts >= MAX_TIMEOUT_RETRIES)) {
    // A wait the provider asked for still holds when the run is continued by hand.
    return asked > 0
      ? { kind: 'give_up', reason: 'provider_wait', retryAfterMs: asked }
      : { kind: 'give_up', reason: 'provider_transient' };
  }
  if (asked > 0) return { kind: 'retry', delayMs: asked };
  const base = BACKOFF_MS[Math.min(spent.retries, BACKOFF_MS.length - 1)]!;
  return { kind: 'retry', delayMs: Math.round(base * (1 - JITTER + random() * 2 * JITTER)) };
}
