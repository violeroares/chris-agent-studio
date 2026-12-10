import {
  APPEARANCE_DEFAULTS,
  CODE_FONT_STACKS,
  UI_FONT_STACKS,
  paletteWithContrast,
  themeCssVariables,
} from '@cas/ui';
import {
  ZOOM_LEVELS,
  type ChatWidth,
  type CodeFontId,
  type ContrastPref,
  type MotionPref,
  type UiFontId,
  type ZoomLevel,
} from '@cas/protocol';
import { paletteFor, type ThemePreference } from './theme';

/**
 * Appearance preferences applied to the document (R0-UX.2). Theme stays a
 * separate setting (its chrome sync predates this revision); everything here
 * is persisted through the settings bridge with the defaults documented in
 * @cas/ui APPEARANCE_DEFAULTS.
 */
export interface AppearancePrefs {
  uiFont: UiFontId;
  responseFont: UiFontId;
  zoom: ZoomLevel;
  chatWidth: ChatWidth;
  motion: MotionPref;
  contrast: ContrastPref;
  codeFont: CodeFontId;
  codeFontSize: number;
}

export const APPEARANCE_PREFS_DEFAULTS: AppearancePrefs = {
  uiFont: APPEARANCE_DEFAULTS.uiFont,
  responseFont: APPEARANCE_DEFAULTS.responseFont,
  zoom: APPEARANCE_DEFAULTS.zoom,
  chatWidth: APPEARANCE_DEFAULTS.chatWidth,
  motion: APPEARANCE_DEFAULTS.motion,
  contrast: APPEARANCE_DEFAULTS.contrast,
  codeFont: APPEARANCE_DEFAULTS.codeFont,
  codeFontSize: APPEARANCE_DEFAULTS.codeFontSize,
};

/** Ctrl++ / Ctrl+- step through the presets, clamped at both ends. */
export function stepZoom(current: ZoomLevel, direction: 1 | -1): ZoomLevel {
  const index = ZOOM_LEVELS.indexOf(current);
  if (index === -1) {
    return APPEARANCE_DEFAULTS.zoom;
  }
  const next = Math.min(Math.max(index + direction, 0), ZOOM_LEVELS.length - 1);
  return ZOOM_LEVELS[next] ?? current;
}

/**
 * Font/size custom properties for the active preferences. Stacks live in
 * @cas/ui (single source of truth); only the selected ones are written.
 */
export function appearanceCssVariables(prefs: AppearancePrefs): string {
  return [
    `--f-ui:${UI_FONT_STACKS[prefs.uiFont]};`,
    `--f-response:${UI_FONT_STACKS[prefs.responseFont]};`,
    `--f-code:${CODE_FONT_STACKS[prefs.codeFont]};`,
    `--code-size:${prefs.codeFontSize}px;`,
  ].join('');
}

/**
 * Single writer for the document appearance: palette variables (with the
 * enhanced-contrast overrides when requested), font variables, the
 * data-motion/data-contrast attributes and the native window chrome sync.
 * Replaces applyTheme inside the app shell (applyTheme remains for the
 * pre-paint default in main.tsx).
 */
export function applyAppearance(theme: ThemePreference, prefs: AppearancePrefs): void {
  const palette = paletteWithContrast(paletteFor(theme), prefs.contrast);
  document.documentElement.style.cssText = themeCssVariables(palette) + appearanceCssVariables(prefs);
  document.documentElement.dataset['theme'] = palette.colorScheme;
  document.documentElement.dataset['motion'] = prefs.motion;
  document.documentElement.dataset['contrast'] = prefs.contrast;
  document.body.classList.toggle('t-dark', palette.colorScheme === 'dark');
  document.body.classList.toggle('t-light', palette.colorScheme === 'light');
  void window.casWindow?.setTheme(theme)?.catch(() => undefined);
}
