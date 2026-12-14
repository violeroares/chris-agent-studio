import { describe, it, expect } from 'vitest';
import { fitSections, inflate, estimateTokens } from './context-tokens';

describe('context estimates', () => {
  it.each([
    [0, 0],
    [20, 0],
    [80, 100],
    [100, 100],
    [120, 100],
  ])('bounds sections %i to %i', (value, limit) => {
    const rows = fitSections([{ tokens: value / 2 }, { tokens: value / 2 }], limit);
    expect(rows.every((r) => r.tokens >= 0)).toBe(true);
    expect(rows.reduce((n, r) => n + r.tokens, 0)).toBe(Math.min(value, limit));
  });
  it('keeps empty estimates empty and rounds up the conservative adjustment', () => {
    expect(estimateTokens('')).toBe(0);
    expect(inflate(0)).toBe(0);
    expect(inflate(1)).toBe(2);
  });
});
