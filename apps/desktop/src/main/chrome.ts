/**
 * Window chrome colors for the frameless window (DESIGN-SYSTEM.md §13:
 * titleBarOverlay ends one pixel above the header separator; the controls sit at the right end of the header,
 * which is transparent over the work area, so they use its color).
 *
 * Values mirror LIGHT_PALETTE/DARK_PALETTE from @cas/ui (single design
 * source of truth); chrome.test.ts asserts the parity so the two cannot
 * drift silently. The main process keeps its own constants to avoid
 * bundling i18next/react-i18next into the main process.
 */
export type ThemePreference = 'light' | 'dark' | 'auto';

export interface ChromeColors {
  /** titleBarOverlay background (matches --bg, the work area behind the header). */
  readonly color: string;
  /** titleBarOverlay glyph color (matches --ink). */
  readonly symbolColor: string;
  /** Window background while loading (matches --bg). */
  readonly backgroundColor: string;
}

export const CHROME_LIGHT: ChromeColors = Object.freeze({
  color: '#FFFFFF',
  symbolColor: '#242424',
  backgroundColor: '#FFFFFF',
});

export const CHROME_DARK: ChromeColors = Object.freeze({
  color: '#262626',
  symbolColor: '#EEEEEB',
  backgroundColor: '#262626',
});

// The renderer header is 46 CSS pixels. Leave its separator outside the native overlay.
export const CHROME_OVERLAY_HEIGHT = 45;

export function resolveChrome(preference: ThemePreference, systemDark: boolean): ChromeColors {
  if (preference === 'dark') {
    return CHROME_DARK;
  }
  if (preference === 'light') {
    return CHROME_LIGHT;
  }
  return systemDark ? CHROME_DARK : CHROME_LIGHT;
}
