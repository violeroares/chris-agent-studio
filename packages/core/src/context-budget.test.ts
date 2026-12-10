import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import type { ModelMessage } from '@cas/protocol';
import {
  CHARS_PER_ESTIMATED_TOKEN,
  MIN_USEFUL_OUTPUT_RESERVATION,
  estimateMessagesTokens,
  estimateTokens,
  planOutputReservation,
} from './context-budget';

function message(role: ModelMessage['role'], text: string): ModelMessage {
  return { role, parts: [{ type: 'text', text }] };
}

describe('estimateTokens', () => {
  it('returns 0 for empty text', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('estimates ~3 characters per token, always rounding up', () => {
    expect(estimateTokens('abc')).toBe(1);
    expect(estimateTokens('abcd')).toBe(2);
    expect(estimateTokens('a'.repeat(300))).toBe(100);
    expect(CHARS_PER_ESTIMATED_TOKEN).toBe(3);
  });
});

describe('estimateMessagesTokens', () => {
  it('sums the estimates of every message text part', () => {
    const messages = [message('system', 'abc'), message('user', 'abcd'), message('assistant', 'efgh')];
    // 1 + 2 + 2 = 5
    expect(estimateMessagesTokens(messages)).toBe(5);
  });

  it('returns 0 for an empty history', () => {
    expect(estimateMessagesTokens([])).toBe(0);
  });
});

describe('planOutputReservation', () => {
  const base = { estimatedInputTokens: 100, modelId: 'm1' };

  it('returns undefined when no reservation candidate exists', () => {
    expect(planOutputReservation({ ...base, contextWindow: null })).toBeUndefined();
  });

  it('ignores non-positive and non-integer candidates', () => {
    expect(
      planOutputReservation({
        ...base,
        contextWindow: null,
        requested: 0,
        modelMaxOutputTokens: -5,
        providerMaxOutputTokens: 1.5,
      }),
    ).toBeUndefined();
  });

  it('takes the minimum of requested, model and provider maxima', () => {
    expect(
      planOutputReservation({
        ...base,
        contextWindow: null,
        requested: 4096,
        modelMaxOutputTokens: 8192,
        providerMaxOutputTokens: 2048,
      }),
    ).toBe(2048);
  });

  it('skips the local check when the context window is unknown', () => {
    // Even a huge request is forwarded: the provider classifies overflow errors.
    expect(
      planOutputReservation({ ...base, contextWindow: null, requested: 1_000_000 }),
    ).toBe(1_000_000);
  });

  it('keeps the reservation when the request fits the window', () => {
    expect(
      planOutputReservation({
        ...base,
        contextWindow: 8192,
        estimatedInputTokens: 7000,
        requested: 1024,
      }),
    ).toBe(1024);
  });

  it('reduces the reservation to the minimum useful value when the request does not fit', () => {
    expect(
      planOutputReservation({
        ...base,
        contextWindow: 8192,
        estimatedInputTokens: 7000,
        requested: 4096,
      }),
    ).toBe(MIN_USEFUL_OUTPUT_RESERVATION);
    expect(MIN_USEFUL_OUTPUT_RESERVATION).toBe(1024);
  });

  it('throws an actionable CONTEXT_OVERFLOW when even the minimum does not fit', () => {
    let caught: unknown;
    try {
      planOutputReservation({
        ...base,
        contextWindow: 2048,
        estimatedInputTokens: 2000,
        requested: 4096,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DomainError);
    const domain = caught as DomainError;
    expect(domain.code).toBe('CONTEXT_OVERFLOW');
    expect(domain.retryable).toBe(false);
    expect(domain.details).toMatchObject({
      estimatedInputTokens: 2000,
      contextWindow: 2048,
      minReservation: MIN_USEFUL_OUTPUT_RESERVATION,
      modelId: 'm1',
    });
    expect(domain.toJSON().code).toBe('CONTEXT_OVERFLOW');
  });
});