import { describe, expect, it } from 'vitest';
import {
  appliedRpW,
  BP_DEFAULT_H,
  BP_MIN_H,
  bpHFromPointer,
  BP_TABS,
  isRpFloat,
  RP_APPLY_RESERVE,
  RP_CODE_TABS,
  RP_DEFAULT_W,
  RP_DRAG_RESERVE,
  RP_FLOAT_W,
  RP_MIN_W,
  rpWFromPointer,
  stepBpH,
  stepRpW,
} from './panels';

describe('BP_TABS', () => {
  it('keeps the six faithful V2.4 tabs in prototype order', () => {
    expect(BP_TABS.map((tab) => tab.id)).toEqual(['terminal', 'jobs', 'logs', 'proc', 'tests', 'diag']);
  });

  it('gives every tab a label key and an icon name', () => {
    for (const tab of BP_TABS) {
      expect(tab.labelKey).toMatch(/^panelTab/);
      expect(tab.icon).toBeTruthy();
    }
  });
});

describe('RP_CODE_TABS', () => {
  it('keeps the seven faithful code tabs in prototype order', () => {
    expect(RP_CODE_TABS.map((tab) => tab.id)).toEqual([
      'files',
      'search',
      'git',
      'diff',
      'browser',
      'servers',
      'ckpt',
    ]);
  });

  it('gives every code tab an rpTab label key and an icon name', () => {
    for (const tab of RP_CODE_TABS) {
      expect(tab.labelKey).toMatch(/^rpTab/);
      expect(tab.icon).toBeTruthy();
    }
  });
});

describe('appliedRpW', () => {
  it('passes the state width through when the viewport leaves room', () => {
    expect(appliedRpW(RP_DEFAULT_W, 1920)).toBe(RP_DEFAULT_W);
    expect(appliedRpW(500, 1400)).toBe(500);
  });

  it('clamps to the viewport minus the layout reserve', () => {
    expect(appliedRpW(900, 1200)).toBe(1200 - RP_APPLY_RESERVE);
  });

  it('never drops below the minimum width', () => {
    expect(appliedRpW(RP_DEFAULT_W, 400)).toBe(RP_MIN_W);
    expect(appliedRpW(100, 1920)).toBe(RP_MIN_W);
  });
});

describe('rpWFromPointer', () => {
  it('derives the width from the pointer distance to the right edge', () => {
    expect(rpWFromPointer(1600, 1600 - 420)).toBe(420);
    expect(rpWFromPointer(1600, 1600 - 800)).toBe(800);
  });

  it('clamps to the minimum and to the drag reserve', () => {
    expect(rpWFromPointer(1600, 1500)).toBe(RP_MIN_W);
    expect(rpWFromPointer(1600, 100)).toBe(1600 - RP_DRAG_RESERVE);
  });

  it('degrades gracefully on tiny viewports', () => {
    expect(rpWFromPointer(300, 100)).toBe(RP_MIN_W);
  });
});

describe('bpHFromPointer', () => {
  it('derives the height from the panel bottom minus the pointer Y', () => {
    expect(bpHFromPointer(800, 800 - 240, 800)).toBe(240);
    expect(bpHFromPointer(800, 600, 800)).toBe(200);
  });

  it('caps at 70 % of the center area and floors at the minimum', () => {
    expect(bpHFromPointer(1000, 0, 1000)).toBe(Math.round(1000 * 0.7));
    expect(bpHFromPointer(800, 790, 800)).toBe(BP_MIN_H);
    expect(bpHFromPointer(100, 90, 100)).toBe(BP_MIN_H);
  });
});

describe('keyboard steps', () => {
  it('stepRpW moves by the delta and floors at the minimum', () => {
    expect(stepRpW(500, 16)).toBe(484);
    expect(stepRpW(500, -16)).toBe(516);
    expect(stepRpW(100, 16)).toBe(RP_MIN_W);
  });

  it('stepBpH moves by the delta and floors at the minimum', () => {
    expect(stepBpH(BP_DEFAULT_H, 16)).toBe(BP_DEFAULT_H - 16);
    expect(stepBpH(BP_DEFAULT_H, -16)).toBe(BP_DEFAULT_H + 16);
    expect(stepBpH(100, 16)).toBe(BP_MIN_H);
  });
});

describe('isRpFloat', () => {
  it('floats below the breakpoint and docks at or above it', () => {
    expect(isRpFloat(RP_FLOAT_W - 1)).toBe(true);
    expect(isRpFloat(RP_FLOAT_W)).toBe(false);
    expect(isRpFloat(1920)).toBe(false);
  });
});