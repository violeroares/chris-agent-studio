import { ZOOM_LEVELS } from '@cas/protocol';
import { describe, expect, it } from 'vitest';
import { resolveZoomFactor } from './zoom';

describe('resolveZoomFactor', () => {
  it('maps every documented preset to its Chromium zoom factor', () => {
    expect(resolveZoomFactor(80)).toBeCloseTo(0.8, 10);
    expect(resolveZoomFactor(90)).toBeCloseTo(0.9, 10);
    expect(resolveZoomFactor(100)).toBe(1);
    expect(resolveZoomFactor(110)).toBeCloseTo(1.1, 10);
    expect(resolveZoomFactor(125)).toBeCloseTo(1.25, 10);
    expect(resolveZoomFactor(150)).toBeCloseTo(1.5, 10);
  });

  it('accepts exactly the protocol preset list', () => {
    for (const level of ZOOM_LEVELS) {
      expect(resolveZoomFactor(level)).not.toBeNull();
    }
  });

  it('rejects values outside the presets', () => {
    for (const invalid of [75, 105, 120, 200, 0, -100, 1.5, '100', null, undefined, {}]) {
      expect(resolveZoomFactor(invalid)).toBeNull();
    }
  });
});
