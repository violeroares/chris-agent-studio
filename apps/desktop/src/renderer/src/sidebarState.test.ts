import { describe, expect, it } from 'vitest';
import { clampSbw, computeNarrow, resolveSidebarState, SBW_MAX, SBW_MIN } from './sidebarState';

const MIN_MAIN = 680;
const HYST = 48;

describe('computeNarrow', () => {
  it('enters the narrow state below the minimum main area', () => {
    expect(computeNarrow(MIN_MAIN - 1, false, MIN_MAIN, HYST)).toBe(true);
    expect(computeNarrow(MIN_MAIN, false, MIN_MAIN, HYST)).toBe(false);
  });

  it('leaves the narrow state only past the hysteresis band', () => {
    expect(computeNarrow(MIN_MAIN + HYST - 1, true, MIN_MAIN, HYST)).toBe(true);
    expect(computeNarrow(MIN_MAIN + HYST, true, MIN_MAIN, HYST)).toBe(false);
  });

  it('keeps oscillation inside the band from flipping the state repeatedly', () => {
    // 700 px: narrow already, still narrow (below 728); not narrow yet below 680.
    expect(computeNarrow(700, true, MIN_MAIN, HYST)).toBe(true);
    expect(computeNarrow(700, false, MIN_MAIN, HYST)).toBe(false);
  });
});

describe('resolveSidebarState', () => {
  it('maps wide windows to open or rail by the manual preference', () => {
    expect(resolveSidebarState(false, false, false)).toBe('open');
    expect(resolveSidebarState(false, true, false)).toBe('open');
    expect(resolveSidebarState(false, false, true)).toBe('rail');
  });

  it('maps narrow windows to hidden, or overlay when opened', () => {
    expect(resolveSidebarState(true, false, false)).toBe('hidden');
    expect(resolveSidebarState(true, true, true)).toBe('over');
  });
});

describe('clampSbw', () => {
  it('clamps to the approved bounds', () => {
    expect(clampSbw(120)).toBe(SBW_MIN);
    expect(clampSbw(900)).toBe(SBW_MAX);
    expect(clampSbw(300)).toBe(300);
    expect(SBW_MIN).toBe(200);
    expect(SBW_MAX).toBe(420);
  });
});
