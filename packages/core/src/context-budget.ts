import { DomainError, messageText } from '@cas/protocol';
import type { ModelMessage } from '@cas/protocol';

/**
 * Minimal R1 context protections (instruction §8, decision R1-D10). This is
 * NOT the Context Manager (R2): no compaction, no history rewriting — the
 * original history is always conserved. R1 only:
 * - heuristic token estimation, clearly marked `estimate` (never mixed with
 *   provider-exact metrics);
 * - output reservation = min(requested, model max output, provider default),
 *   reduced to a 1024-token minimum useful reservation when the request does
 *   not fit, and a structured CONTEXT_OVERFLOW (actionable, no automatic
 *   retry) when it still does not fit;
 * - unknown context windows skip the local check and rely on the provider
 *   error being classified (openai-compatible classifyHttpStatus →
 *   context_overflow keywords).
 *
 * Proposed R2 criterion (registered, not implemented here): configurable
 * preventive compaction, initially at 80% of the window, considering the
 * output reservation and the size of the next request (OpenCode was observed
 * exhausting the full context before compacting).
 */

export const CHARS_PER_ESTIMATED_TOKEN = 3;
export const MIN_USEFUL_OUTPUT_RESERVATION = 1024;

/** Heuristic estimate: ~3 characters per token. Always `estimate`, never exact. */
export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / CHARS_PER_ESTIMATED_TOKEN);
}

export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  return messages.reduce((total, message) => total + estimateTokens(messageText(message)), 0);
}

export interface ReservationPlanInput {
  readonly estimatedInputTokens: number;
  /** null/undefined = unknown window → no local check. */
  readonly contextWindow: number | null | undefined;
  readonly requested?: number | undefined;
  readonly modelMaxOutputTokens?: number | null | undefined;
  readonly providerMaxOutputTokens?: number | undefined;
  readonly modelId: string;
}

/**
 * Computes the effective `max_tokens` reservation for a request or throws
 * CONTEXT_OVERFLOW when even the minimum useful reservation does not fit.
 */
export function planOutputReservation(input: ReservationPlanInput): number | undefined {
  const candidates = [
    input.requested,
    input.modelMaxOutputTokens ?? undefined,
    input.providerMaxOutputTokens,
  ].filter((value): value is number => value !== undefined && Number.isInteger(value) && value > 0);
  if (candidates.length === 0) {
    return undefined;
  }
  let reservation = Math.min(...candidates);
  const window = input.contextWindow ?? null;
  if (window === null) {
    return reservation;
  }
  if (input.estimatedInputTokens + reservation > window) {
    reservation = Math.min(reservation, MIN_USEFUL_OUTPUT_RESERVATION);
    if (input.estimatedInputTokens + reservation > window) {
      throw new DomainError(
        'CONTEXT_OVERFLOW',
        `estimated input ~${String(input.estimatedInputTokens)} tokens + minimum reservation ${String(MIN_USEFUL_OUTPUT_RESERVATION)} exceed the context window ${String(window)} of model "${input.modelId}"`,
        {
          retryable: false,
          details: {
            estimatedInputTokens: input.estimatedInputTokens,
            contextWindow: window,
            minReservation: MIN_USEFUL_OUTPUT_RESERVATION,
            modelId: input.modelId,
          },
        },
      );
    }
  }
  return reservation;
}