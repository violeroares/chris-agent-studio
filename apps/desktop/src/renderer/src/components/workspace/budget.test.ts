import { describe, expect, it } from 'vitest';
import { formatTokens } from './budget';

describe('formatTokens (display only)', () => {
  it('keeps whole numbers below 1000', () => {
    expect(formatTokens(0, 'es')).toBe('0');
    expect(formatTokens(999, 'es')).toBe('999');
  });

  it.each([
    [50_784, 'es', '50,8 K'],
    [262_144, 'es', '262,1 K'],
    [2_352_091, 'es', '2,35 M'],
    [100_000, 'es', '100 K'],
    [50_784, 'en', '50.8 K'],
    [2_352_091, 'en', '2.35 M'],
    [999_960, 'es', '1 M'],
  ])('abbreviates %i in %s as %s', (value, language, expected) => {
    expect(formatTokens(value, language)).toBe(expected);
  });
});
