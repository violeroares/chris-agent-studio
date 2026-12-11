/**
 * Adaptive conversation header (DESIGN-SYSTEM.md §17.1, HANDOFF-R1-UX.md §12,
 * prototype `h1Fit`, claude-v2.4.html): picks the widest level (Amplio /
 * Estrecho / Mínimo) in which the title keeps its minimum width and the left
 * block does not overflow. Pure decision function; the component measures the
 * DOM (with the generation state reduced to its dot, so starting or ending a
 * generation never changes the level) and applies the resulting classes.
 */
export type H1Level = 'wide' | 'narrow' | 'min';

export interface H1Probe {
  /** The left block overflows its box (`scrollWidth > clientWidth + 2`). */
  readonly leftOverflows: boolean;
  /** Presence of the title name element (`.h1-ttl .nm`). */
  readonly hasTitle: boolean;
  /** Rendered title width (`clientWidth`), meaningful when `hasTitle`. */
  readonly titleWidth: number;
  /** Natural title width (`scrollWidth`), meaningful when `hasTitle`. */
  readonly titleNatural: number;
}

export interface H1Decision {
  readonly level: H1Level;
  /** Extreme minimum (title below 96 px): hide the generation state and the compact-mode chevron. */
  readonly xs: boolean;
  /** «Generando» reduced to its dot because the label would steal the title minimum. */
  readonly genc: boolean;
}

/** Level minimums (§17.1): Amplio 240 px, Estrecho 160 px, Mínimo «the rest». */
export const H1_MIN_WIDE = 240;
export const H1_MIN_NARROW = 160;
/** Extreme-minimum threshold: below this title width the generation dot hides. */
export const H1_XS_TITLE = 96;

export interface H1Probes {
  /** Per-level probe measured with the generation state reduced to its dot. */
  readonly dot: Readonly<Record<H1Level, H1Probe>>;
  /** Probe measured with the «Generando» label shown; only when it exists. */
  readonly label?: Readonly<Partial<Record<H1Level, H1Probe>>> | undefined;
}

/** §12.3.2: no overflow and the title keeps at least `min(natural, minimum)`. */
export function h1Fits(probe: H1Probe, min: number): boolean {
  if (probe.leftOverflows) {
    return false;
  }
  if (!probe.hasTitle) {
    return true;
  }
  return probe.titleWidth >= Math.min(probe.titleNatural, min) - 2;
}

export function pickH1Level(probes: H1Probes): H1Decision {
  const chain: ReadonlyArray<readonly [H1Level, number]> = [
    ['wide', H1_MIN_WIDE],
    ['narrow', H1_MIN_NARROW],
    ['min', 0],
  ];
  let level: H1Level = 'min';
  for (const [candidate, min] of chain) {
    // The minimum level always fits: the title takes the remaining space.
    if (min === 0 || h1Fits(probes.dot[candidate], min)) {
      level = candidate;
      break;
    }
  }
  // §12.3.3: extreme minimum hides the generation state and the chevron.
  const xs = level === 'min' && probes.dot.min.hasTitle && probes.dot.min.titleWidth < H1_XS_TITLE;
  // §12.3 step 3: the label shows only if it does not steal the title minimum.
  let genc = false;
  const labelProbe = probes.label?.[level];
  if (labelProbe !== undefined) {
    const min = level === 'wide' ? H1_MIN_WIDE : level === 'narrow' ? H1_MIN_NARROW : H1_XS_TITLE;
    genc = !h1Fits(labelProbe, min);
  }
  return { level, xs, genc };
}

/** Class suffixes applied to the header element (the prototype uses `h1-*`). */
export const H1_CLASSES: readonly string[] = ['h1', 'h1-wide', 'h1-narrow', 'h1-min', 'h1-xs', 'h1-genc'];
