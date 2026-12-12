import { describe, expect, it } from 'vitest';
import { clampThresholdPercent, compactionInputThreshold } from './budget';
import { retentionBudget } from './retention';

/** UX-16: the person may compact earlier, never later than the policy. */
describe('configurable compaction threshold', () => {
  it('only ever lowers the threshold, within fixed bounds', () => {
    expect(clampThresholdPercent(undefined)).toBe(80);
    expect(clampThresholdPercent(60)).toBe(60);
    expect(clampThresholdPercent(95)).toBe(80);
    expect(clampThresholdPercent(10)).toBe(50);
    expect(clampThresholdPercent(Number.NaN)).toBe(80);
  });

  it('applies to the compaction and to what is left out alike', () => {
    expect(compactionInputThreshold(100_000, 8_000)).toBe(72_000);
    expect(compactionInputThreshold(100_000, 8_000, 60)).toBe(52_000);
    expect(retentionBudget(100_000, 8_000, 60).threshold).toBe(52_000);
  });
});
