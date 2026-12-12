import { DomainError } from '@cas/protocol';
import { PERSISTENCE_ERROR_REASON } from '../persistence-failure';

/** Where a run failure came from; the first stage that sees the error names it. */
export type RunErrorSource = 'provider' | 'runtime' | 'context' | 'tool' | 'storage';

/** Fixed texts: neither a remote message nor an arbitrary exception reaches events, store or UI. */
const FAILURE_MESSAGES: Record<RunErrorSource, string> = {
  provider: 'Provider operation failed',
  runtime: 'Run execution failed',
  context: 'Context preparation failed',
  tool: 'Tool execution failed',
  storage: 'Run data could not be saved',
};

const errorSources = new WeakMap<object, RunErrorSource>();

function attribute(error: unknown, source: RunErrorSource): unknown {
  if (typeof error === 'object' && error !== null && !errorSources.has(error)) {
    errorSources.set(error, source);
  }
  return error;
}

export async function during<T>(source: RunErrorSource, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw attribute(error, source);
  }
}

export function duringSync<T>(source: RunErrorSource, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw attribute(error, source);
  }
}

export function writing<T>(work: () => T): T {
  return duringSync('storage',work);
}

/** The publishable form of a run failure: code and origin, never foreign text or details. */
export function publicRunError(error: unknown): DomainError {
  const source = (typeof error === 'object' && error !== null ? errorSources.get(error) : undefined) ?? 'runtime';
  if (error instanceof DomainError && error.details?.['reason'] === PERSISTENCE_ERROR_REASON) {
    return new DomainError('INTERNAL', FAILURE_MESSAGES.storage, {
      retryable: false,
      details: { source: 'storage', reason: PERSISTENCE_ERROR_REASON },
    });
  }
  if (!(error instanceof DomainError)) {
    const message = source === 'storage' ? FAILURE_MESSAGES.storage : FAILURE_MESSAGES.runtime;
    return new DomainError('INTERNAL', message, { details: { source } });
  }
  return new DomainError(error.code, FAILURE_MESSAGES[source], {
    retryable: error.retryable,
    details: { source },
  });
}

/** The persisted reason a run stopped (R3.1-DISENO §3). */
export function stopReasonFor(error: DomainError): string {
  const reason = error.details?.['reason'];
  if (typeof reason === 'string') return reason;
  if (error.details?.['source'] === 'storage') return 'persistence_error';
  switch (error.code) {
    case 'CONTEXT_OVERFLOW':
      return 'context_overflow';
    case 'AUTH_INVALID':
    case 'AUTH_EXPIRED':
      return 'auth';
    case 'INVALID_REQUEST':
      return 'invalid_request';
    case 'CONTENT_FILTERED':
      return 'content_filtered';
    case 'ENGINE_OUT_OF_MEMORY':
      return 'engine_oom';
    case 'INTERNAL':
      return 'internal';
    default:
      return 'provider_transient';
  }
}
