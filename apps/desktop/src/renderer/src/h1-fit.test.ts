import { describe, expect, it } from 'vitest';
import { h1Fits, pickH1Level, type H1Level, type H1Probe } from './h1-fit';

function probe(overrides: Partial<H1Probe> = {}): H1Probe {
  return {
    leftOverflows: false,
    hasTitle: true,
    titleWidth: 200,
    titleNatural: 200,
    ...overrides,
  };
}

function allLevels(value: H1Probe): Record<H1Level, H1Probe> {
  return { wide: value, narrow: value, min: value };
}

describe('h1Fits', () => {
  it('rejects an overflowing left block regardless of the title', () => {
    expect(h1Fits(probe({ leftOverflows: true }), 240)).toBe(false);
  });

  it('accepts any level when there is no title element', () => {
    expect(h1Fits(probe({ hasTitle: false, leftOverflows: false }), 0)).toBe(true);
  });

  it('requires the rendered title to keep min(natural, minimum) - 2', () => {
    // Natural 300, minimum 240 → needs at least 238 px.
    expect(h1Fits(probe({ titleNatural: 300, titleWidth: 238 }), 240)).toBe(true);
    expect(h1Fits(probe({ titleNatural: 300, titleWidth: 237 }), 240)).toBe(false);
    // Short titles (natural below the minimum) only need their natural width.
    expect(h1Fits(probe({ titleNatural: 120, titleWidth: 120 }), 240)).toBe(true);
    expect(h1Fits(probe({ titleNatural: 120, titleWidth: 117 }), 240)).toBe(false);
  });
});

describe('pickH1Level', () => {
  it('picks the widest level whose title keeps its minimum', () => {
    const decision = pickH1Level({
      dot: {
        wide: probe({ titleNatural: 300, titleWidth: 250 }),
        narrow: probe({ titleNatural: 300, titleWidth: 170 }),
        min: probe({ titleNatural: 300, titleWidth: 90 }),
      },
    });
    expect(decision).toEqual({ level: 'wide', xs: false, genc: false });
  });

  it('falls back to narrow when the wide minimum fails', () => {
    const decision = pickH1Level({
      dot: {
        wide: probe({ titleNatural: 300, titleWidth: 180 }),
        narrow: probe({ titleNatural: 300, titleWidth: 170 }),
        min: probe({ titleNatural: 300, titleWidth: 90 }),
      },
    });
    expect(decision.level).toBe('narrow');
  });

  it('always reaches minimum when nothing fits', () => {
    const decision = pickH1Level({
      dot: {
        wide: probe({ leftOverflows: true }),
        narrow: probe({ leftOverflows: true }),
        min: probe({ titleNatural: 300, titleWidth: 120 }),
      },
    });
    expect(decision.level).toBe('min');
  });

  it('flags the extreme minimum when the title drops below 96 px', () => {
    const small = probe({ titleNatural: 300, titleWidth: 95 });
    const decision = pickH1Level({ dot: allLevels(small) });
    expect(decision.level).toBe('min');
    expect(decision.xs).toBe(true);
    // At exactly 96 px the chevron and the dot survive.
    expect(pickH1Level({ dot: allLevels(probe({ titleWidth: 96 })) }).xs).toBe(false);
  });

  it('never flags xs outside the minimum level', () => {
    const decision = pickH1Level({
      dot: {
        wide: probe({ titleNatural: 300, titleWidth: 250 }),
        narrow: probe({ titleWidth: 40 }),
        min: probe({ titleWidth: 40 }),
      },
    });
    expect(decision.level).toBe('wide');
    expect(decision.xs).toBe(false);
  });

  it('reduces «Generando» to the dot only when the label steals the title minimum', () => {
    // Wide level, label shown → title drops below its minimum.
    const decision = pickH1Level({
      dot: { wide: probe({ titleNatural: 300, titleWidth: 250 }), narrow: probe(), min: probe() },
      label: { wide: probe({ titleNatural: 300, titleWidth: 200 }) },
    });
    expect(decision.level).toBe('wide');
    expect(decision.genc).toBe(true);
    // Label shown and the title keeps the minimum → the label stays.
    const kept = pickH1Level({
      dot: { wide: probe({ titleNatural: 300, titleWidth: 250 }), narrow: probe(), min: probe() },
      label: { wide: probe({ titleNatural: 300, titleWidth: 245 }) },
    });
    expect(kept.genc).toBe(false);
  });

  it('uses the 96 px rule for the generation label at minimum level', () => {
    // Prototype step 3: at the minimum level the label is checked against the
    // 96 px threshold (`[0,0])[1] || 96`); the label hides when the title
    // cannot keep min(natural, 96) - 2. Here 90 < 94 → «Generando» reduces.
    const decision = pickH1Level({
      dot: {
        wide: probe({ leftOverflows: true }),
        narrow: probe({ leftOverflows: true }),
        min: probe({ titleWidth: 120 }),
      },
      label: { min: probe({ titleNatural: 150, titleWidth: 90 }) },
    });
    expect(decision.level).toBe('min');
    expect(decision.xs).toBe(false);
    expect(decision.genc).toBe(true);
  });
});
