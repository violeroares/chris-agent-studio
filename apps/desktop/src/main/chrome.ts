/**
 * Window chrome colors for the frameless window (DESIGN-SYSTEM.md §13:
 * titleBarOverlay of 46 px; the controls sit at the right end of the header,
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
  color: '#FAF9F6',
  symbolColor: '#242522',
  backgroundColor: '#FAF9F6',
});

export const CHROME_DARK: ChromeColors = Object.freeze({
  color: '#20211F',
  symbolColor: '#EAE8E2',
  backgroundColor: '#20211F',
});

export const CHROME_OVERLAY_HEIGHT = 46;

export function resolveChrome(preference: ThemePreference, systemDark: boolean): ChromeColors {
  if (preference === 'dark') {
    return CHROME_DARK;
  }
  if (preference === 'light') {
    return CHROME_LIGHT;
  }
  return systemDark ? CHROME_DARK : CHROME_LIGHT;
}
