import { DomainError } from '@cas/protocol';

export const PERSISTENCE_ERROR_REASON = 'persistence_error';

/**
 * Runs a write the run depends on. When it fails the run stops: nothing new executes and nothing is
 * retried (R3.1-DISENO §0 bis H). The driver's own text never travels with the error.
 */
export function persisting<T>(work: () => T): T {
  try {
    return work();
  } catch {
    throw new DomainError('INTERNAL', 'run data could not be saved', {
      retryable: false,
      details: { source: 'storage', reason: PERSISTENCE_ERROR_REASON },
    });
  }
}
