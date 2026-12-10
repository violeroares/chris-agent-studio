/**
 * Window chrome colors for the frameless window (DESIGN-SYSTEM.md §13:
 * titleBarOverlay of 46 px over the sidebar-colored header).
 *
 * Values mirror LIGHT_PALETTE/DARK_PALETTE from @cas/ui (single design
 * source of truth); chrome.test.ts asserts the parity so the two cannot
 * drift silently. The main process keeps its own constants to avoid
 * bundling i18next/react-i18next into the main process.
 */
export type ThemePreference = 'light' | 'dark' | 'auto';

export interface ChromeColors {
  /** titleBarOverlay background (matches --side). */
  readonly color: string;
  /** titleBarOverlay glyph color (matches --ink). */
  readonly symbolColor: string;
  /** Window background while loading (matches --bg). */
  readonly backgroundColor: string;
}

export const CHROME_LIGHT: ChromeColors = Object.freeze({
  color: '#F1F0EC',
  symbolColor: '#242522',
  backgroundColor: '#FAF9F6',
});

export const CHROME_DARK: ChromeColors = Object.freeze({
  color: '#282926',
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
