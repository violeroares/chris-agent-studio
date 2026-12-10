import { DARK_PALETTE, LIGHT_PALETTE } from '@cas/ui';
import { describe, expect, it } from 'vitest';
import { CHROME_DARK, CHROME_LIGHT, resolveChrome } from './chrome';

describe('window chrome colors', () => {
  it('mirror the approved light palette', () => {
    expect(CHROME_LIGHT.color).toBe(LIGHT_PALETTE.side);
    expect(CHROME_LIGHT.symbolColor).toBe(LIGHT_PALETTE.ink);
    expect(CHROME_LIGHT.backgroundColor).toBe(LIGHT_PALETTE.bg);
  });

  it('mirror the approved dark palette', () => {
    expect(CHROME_DARK.color).toBe(DARK_PALETTE.side);
    expect(CHROME_DARK.symbolColor).toBe(DARK_PALETTE.ink);
    expect(CHROME_DARK.backgroundColor).toBe(DARK_PALETTE.bg);
  });

  it('resolve explicit and automatic preferences', () => {
    expect(resolveChrome('light', true)).toEqual(CHROME_LIGHT);
    expect(resolveChrome('dark', false)).toEqual(CHROME_DARK);
    expect(resolveChrome('auto', true)).toEqual(CHROME_DARK);
    expect(resolveChrome('auto', false)).toEqual(CHROME_LIGHT);
  });
});
