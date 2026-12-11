import { describe, expect, it } from 'vitest';
import {
  exceedsCompactionThreshold,
  MIN_USEFUL_OUTPUT_RESERVATION,
  planReservation,
  safetyMargin,
} from './budget';
import { estimateTokens } from './tokens';

describe('estimateTokens', () => {
  it('returns 0 for empty text and ~3 characters per token for prose', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a'.repeat(300))).toBe(100);
    expect(estimateTokens('abcd')).toBe(2);
  });

  it('counts fenced code more densely than prose', () => {
    const code = '```\n' + 'x'.repeat(300) + '\n```';
    expect(estimateTokens(code)).toBeGreaterThan(estimateTokens('x'.repeat(code.length)));
  });

  it('counts one token per CJK character', () => {
    expect(estimateTokens('漢字漢字漢字')).toBe(6);
  });
});

describe('safetyMargin', () => {
  it('is 3% of the window with a floor of 256', () => {
    expect(safetyMargin(4_000)).toBe(256);
    expect(safetyMargin(196_608)).toBe(5_899);
  });
});

describe('planReservation', () => {
  it('forwards the declared limits untouched when the window is unknown', () => {
    expect(planReservation({ inputTokens: 9e6, contextWindow: null })).toMatchObject({
      reservation: undefined,
      fits: true,
    });
    expect(
      planReservation({ inputTokens: 1, contextWindow: null, userLimit: 4096, modelMaxOutput: 2048 })
        .reservation,
    ).toBe(2048);
  });

  it('solves the 32k case: a 32000 request on a 32k window never starves the input', () => {
    const plan = planReservation({ inputTokens: 20_000, contextWindow: 32_768, userLimit: 32_000 });
    expect(plan.fits).toBe(true);
    expect(plan.reduced).toBe(true);
    expect(plan.reservation).toBe(32_768 - 20_000 - safetyMargin(32_768));
  });

  it.each([
    [32_768, 8_192],
    [196_608, 8_192],
    [1_000_000, 8_192],
  ])('defaults to a bounded reservation on a %i window', (contextWindow, expected) => {
    expect(planReservation({ inputTokens: 100, contextWindow }).reservation).toBe(expected);
  });

  it('caps the default at a quarter of the window, even if the model claims all of it', () => {
    expect(
      planReservation({ inputTokens: 100, contextWindow: 196_608, modelMaxOutput: 196_608 }).reservation,
    ).toBe(49_152);
  });

  it('respects the user limit when it fits', () => {
    expect(
      planReservation({ inputTokens: 100, contextWindow: 196_608, userLimit: 32_000 }).reservation,
    ).toBe(32_000);
  });

  it('reports that it does not fit below the minimum useful reservation', () => {
    const plan = planReservation({ inputTokens: 32_000, contextWindow: 32_768 });
    expect(plan.fits).toBe(false);
    expect(MIN_USEFUL_OUTPUT_RESERVATION).toBe(1024);
  });
});

describe('exceedsCompactionThreshold', () => {
  it('triggers when input plus reservation pass 80% of the window', () => {
    expect(exceedsCompactionThreshold({ inputTokens: 70, reservation: 9, contextWindow: 100 })).toBe(false);
    expect(exceedsCompactionThreshold({ inputTokens: 70, reservation: 11, contextWindow: 100 })).toBe(true);
  });

  it('counts at most a quarter of the window as reservation', () => {
    expect(exceedsCompactionThreshold({ inputTokens: 50, reservation: 90, contextWindow: 100 })).toBe(false);
  });

  it('never triggers when the window is unknown', () => {
    expect(
      exceedsCompactionThreshold({ inputTokens: 9e6, reservation: 1, contextWindow: null }),
    ).toBe(false);
  });
});
