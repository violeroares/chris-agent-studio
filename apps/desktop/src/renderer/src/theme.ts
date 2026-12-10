import { DARK_PALETTE, LIGHT_PALETTE, themeCssVariables, type ThemePalette } from '@cas/ui';

export type ThemePreference = 'light' | 'dark' | 'auto';
export type EffectiveTheme = 'light' | 'dark';

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveEffectiveTheme(preference: ThemePreference, systemDark: boolean): EffectiveTheme {
  if (preference === 'auto') {
    return systemDark ? 'dark' : 'light';
  }
  return preference;
}

export function paletteFor(preference: ThemePreference, systemDark = systemPrefersDark()): ThemePalette {
  return resolveEffectiveTheme(preference, systemDark) === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

/**
 * Applies the theme to the document: CSS variables from the approved
 * tokens (@cas/ui), the t-light/t-dark body class and the native window
 * chrome (best effort; absent in unit tests). Used for the pre-paint default
 * in main.tsx; inside the app shell the single writer is applyAppearance
 * (appearance.ts), which layers the R0-UX.2 preferences on top.
 */
export function applyTheme(preference: ThemePreference): void {
  const palette = paletteFor(preference);
  document.documentElement.style.cssText = themeCssVariables(palette);
  document.documentElement.dataset['theme'] = palette.colorScheme;
  document.body.classList.toggle('t-dark', palette.colorScheme === 'dark');
  document.body.classList.toggle('t-light', palette.colorScheme === 'light');
  void window.casWindow?.setTheme(preference)?.catch(() => undefined);
}

export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  if (typeof query.addEventListener !== 'function') {
    return () => undefined;
  }
  const listener = (): void => {
    onChange();
  };
  query.addEventListener('change', listener);
  return () => {
    query.removeEventListener('change', listener);
  };
}
