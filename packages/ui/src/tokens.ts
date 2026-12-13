import type { ChatWidth, CodeFontId, MotionPref, ContrastPref, UiFontId, ZoomLevel } from '@cas/protocol';

export const FONTS = {
  serif: '"Sitka Heading","Sitka Text","Iowan Old Style",Charter,"Bitstream Charter",Cambria,Georgia,serif',
  sans: '"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif',
  mono: '"Cascadia Code","Cascadia Mono",Consolas,"SFMono-Regular",ui-monospace,Menlo,monospace',
} as const;

/**
 * Selectable font stacks (R0-UX.2, Settings > Appearance). System fonts
 * only — nothing is ever downloaded. The ids are the protocol contract
 * (@cas/protocol uiFontSchema/codeFontSchema); the maps live here because
 * stacks are presentation.
 */
export const UI_FONT_STACKS: Record<UiFontId, string> = {
  default: FONTS.sans,
  system: 'system-ui,-apple-system,"Segoe UI","Helvetica Neue",Arial,sans-serif',
  serif: FONTS.serif,
} as const;

export const CODE_FONT_STACKS: Record<CodeFontId, string> = {
  default: FONTS.mono,
  system: 'ui-monospace,"Cascadia Mono",Consolas,Menlo,monospace',
  consolas: 'Consolas,"Cascadia Mono",ui-monospace,Menlo,monospace',
} as const;

export const RADIUS = {
  sm: '6px',
  md: '10px',
  lg: '14px',
  pill: '999px',
} as const;

export const SPACING = {
  s1: '4px',
  s2: '8px',
  s3: '12px',
  s4: '16px',
  s5: '20px',
  s6: '24px',
  s7: '32px',
  s8: '40px',
  s9: '56px',
} as const;

export const MOTION = {
  fast: '120ms',
  med: '200ms',
  ease: 'cubic-bezier(.2,.7,.2,1)',
} as const;

export const LAYOUT = {
  headerHeight: 46,
  iconSize: 20,
  sidebarWidth: 264,
  sidebarRailWidth: 56,
  sidebarMinMain: 680,
  sidebarHysteresis: 48,
  rightPanelWidth: 420,
} as const;

export interface ThemePalette {
  readonly bg: string;
  readonly side: string;
  readonly line: string;
  readonly line2: string;
  readonly ink: string;
  readonly ink2: string;
  readonly ink2s: string;
  readonly ink3: string;
  readonly acc: string;
  readonly accSoft: string;
  readonly accLine: string;
  readonly onAcc: string;
  readonly surface: string;
  readonly raise: string;
  readonly hover: string;
  readonly press: string;
  readonly sel: string;
  readonly btn: string;
  readonly onBtn: string;
  readonly ok: string;
  readonly okSoft: string;
  readonly warn: string;
  readonly warnSoft: string;
  readonly err: string;
  readonly errSoft: string;
  readonly info: string;
  readonly infoSoft: string;
  readonly illFill: string;
  readonly illInk: string;
  readonly shadow: string;
  readonly codeBg: string;
  readonly tokK: string;
  readonly tokS: string;
  readonly tokC: string;
  readonly tokN: string;
  readonly tokF: string;
  readonly av1: string;
  readonly av2: string;
  readonly av3: string;
  readonly av4: string;
  readonly av5: string;
  readonly av6: string;
  readonly colorScheme: 'light' | 'dark';
}

export const LIGHT_PALETTE: ThemePalette = {
  bg: '#FFFFFF',
  side: '#F7F7F5',
  line: '#E5E5E3',
  line2: '#EEEEEC',
  ink: '#242424',
  ink2: '#70706D',
  ink2s: '#666663',
  ink3: '#A0A09C',
  acc: '#537B64',
  accSoft: 'rgba(83,123,100,.11)',
  accLine: 'rgba(83,123,100,.35)',
  onAcc: '#FFFFFF',
  surface: '#FFFFFF',
  raise: '#FFFFFF',
  hover: '#F0F0EE',
  press: '#E8E8E5',
  sel: '#EBEBE8',
  btn: '#242424',
  onBtn: '#FFFFFF',
  ok: '#3F7A52',
  okSoft: 'rgba(63,122,82,.11)',
  warn: '#9A6A12',
  warnSoft: 'rgba(176,124,26,.12)',
  err: '#B04434',
  errSoft: 'rgba(176,68,52,.10)',
  info: '#466C91',
  infoSoft: 'rgba(70,108,145,.11)',
  illFill: '#F0F0EE',
  illInk: '#2B2B2B',
  shadow: '0 1px 2px rgba(36,37,34,.06),0 8px 28px rgba(36,37,34,.09)',
  codeBg: '#F7F7F5',
  tokK: '#7A4E7E',
  tokS: '#4E7A57',
  tokC: '#8E8F86',
  tokN: '#9A5B2E',
  tokF: '#3E6A8E',
  av1: '#537B64',
  av2: '#B0704F',
  av3: '#A88731',
  av4: '#5E7594',
  av5: '#86687F',
  av6: '#6F7466',
  colorScheme: 'light',
};

export const DARK_PALETTE: ThemePalette = {
  bg: '#262626',
  side: '#202020',
  line: '#3D3D3D',
  line2: '#333333',
  ink: '#EEEEEB',
  ink2: '#AAAAA6',
  ink2s: '#AAAAA6',
  ink3: '#7C7C78',
  acc: '#83AA91',
  accSoft: 'rgba(131,170,145,.14)',
  accLine: 'rgba(131,170,145,.42)',
  onAcc: '#1C1C1C',
  surface: '#2B2B2B',
  raise: '#2F2F2F',
  hover: '#333333',
  press: '#3D3D3D',
  sel: '#383838',
  btn: '#EEEEEB',
  onBtn: '#262626',
  ok: '#93C29C',
  okSoft: 'rgba(147,194,156,.13)',
  warn: '#E2B865',
  warnSoft: 'rgba(226,184,101,.13)',
  err: '#E8988A',
  errSoft: 'rgba(232,152,138,.12)',
  info: '#9DB8D6',
  infoSoft: 'rgba(157,184,214,.12)',
  illFill: '#333333',
  illInk: '#E4E4E0',
  shadow: '0 1px 2px rgba(0,0,0,.3),0 10px 32px rgba(0,0,0,.38)',
  codeBg: '#1E1E1E',
  tokK: '#CDA6CB',
  tokS: '#A9C9A4',
  tokC: '#7E7F77',
  tokN: '#E0B48A',
  tokF: '#A7C3E0',
  av1: '#83AA91',
  av2: '#D69F84',
  av3: '#D6BC75',
  av4: '#9DB2CF',
  av5: '#C3A5BC',
  av6: '#B5B9AB',
  colorScheme: 'dark',
};

function camelToKebab(name: string): string {
  return name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

export function themeCssVariables(palette: ThemePalette): string {
  const entries = Object.entries(palette) as [keyof ThemePalette, string][];
  const declarations = entries
    .filter(([key]) => key !== 'colorScheme')
    .map(([key, value]) => `--${camelToKebab(key)}:${value};`);
  declarations.push(`color-scheme:${palette.colorScheme};`);
  return declarations.join('');
}

/**
 * Conversation column widths (DESIGN-SYSTEM.md §1: normal = 780 px).
 * Contract for R1 (usable chat); persisted and selectable since R0-UX.2
 * but not yet applied to any rendered conversation.
 */
export const CHAT_WIDTHS: Record<ChatWidth, number> = {
  narrow: 640,
  normal: 780,
  wide: 920,
} as const;

/**
 * Enhanced-contrast token overrides (Settings > Accessibility > Contrast).
 * Derived from the approved hues (same families, stronger lightness/alpha);
 * the default palettes above stay untouched. Applied on top of the active
 * palette only while data-contrast="high".
 */
export const HIGH_CONTRAST_OVERRIDES: Record<
  'light' | 'dark',
  Partial<Record<keyof ThemePalette, string>>
> = {
  light: {
    ink2: '#545451',
    ink2s: '#4A4A47',
    ink3: '#73736F',
    line: '#D6D6D3',
    hover: '#E9E9E6',
    press: '#DCDCD9',
    sel: '#E1E1DE',
  },
  dark: {
    ink2: '#C8C8C4',
    ink2s: '#D4D4D0',
    ink3: '#9A9A96',
    line: '#525252',
    hover: '#3A3A3A',
    press: '#474747',
    sel: '#414141',
  },
} as const;

/** Palette merged with the enhanced-contrast overrides for the active scheme. */
export function paletteWithContrast(palette: ThemePalette, contrast: ContrastPref): ThemePalette {
  if (contrast !== 'high') {
    return palette;
  }
  const scheme = palette.colorScheme;
  return {
    ...palette,
    ...HIGH_CONTRAST_OVERRIDES[scheme],
    colorScheme: scheme,
  };
}

/**
 * Documented defaults for every persisted preference (R0-UX.2). The
 * renderer falls back to these when a key was never written (legacy
 * databases, first run); Settings > Appearance > reset restores them.
 */
export const APPEARANCE_DEFAULTS = {
  uiFont: 'default',
  responseFont: 'default',
  zoom: 100,
  chatWidth: 'normal',
  motion: 'system',
  contrast: 'system',
  codeFont: 'default',
  codeFontSize: 13,
  sidebarWidth: LAYOUT.sidebarWidth,
  sidebarCollapsed: false,
} as const satisfies {
  uiFont: UiFontId;
  responseFont: UiFontId;
  zoom: ZoomLevel;
  chatWidth: ChatWidth;
  motion: MotionPref;
  contrast: ContrastPref;
  codeFont: CodeFontId;
  codeFontSize: number;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
};
