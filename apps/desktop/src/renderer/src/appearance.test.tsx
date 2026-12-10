import {
  APPEARANCE_DEFAULTS,
  CODE_FONT_STACKS,
  HIGH_CONTRAST_OVERRIDES,
  LIGHT_PALETTE,
  UI_FONT_STACKS,
} from '@cas/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_PREFS_DEFAULTS,
  applyAppearance,
  appearanceCssVariables,
  stepZoom,
  type AppearancePrefs,
} from './appearance';

interface CasWindowLike {
  setTheme(preference: 'light' | 'dark' | 'auto'): Promise<void>;
  setZoom(percent: number): Promise<void>;
}

function withCasWindow(window_: Partial<CasWindowLike>): () => void {
  const previous = window.casWindow;
  Object.defineProperty(window, 'casWindow', {
    configurable: true,
    value: window_,
    writable: true,
  });
  return () => {
    Object.defineProperty(window, 'casWindow', {
      configurable: true,
      value: previous,
      writable: true,
    });
  };
}

function prefs(overrides: Partial<AppearancePrefs> = {}): AppearancePrefs {
  return { ...APPEARANCE_PREFS_DEFAULTS, ...overrides };
}

afterEach(() => {
  document.body.className = '';
  document.documentElement.style.cssText = '';
  delete (document.documentElement as HTMLElement).dataset['theme'];
  delete (document.documentElement as HTMLElement).dataset['motion'];
  delete (document.documentElement as HTMLElement).dataset['contrast'];
  vi.restoreAllMocks();
});

describe('appearance defaults', () => {
  it('mirror the documented @cas/ui defaults', () => {
    expect(APPEARANCE_PREFS_DEFAULTS.uiFont).toBe(APPEARANCE_DEFAULTS.uiFont);
    expect(APPEARANCE_PREFS_DEFAULTS.responseFont).toBe(APPEARANCE_DEFAULTS.responseFont);
    expect(APPEARANCE_PREFS_DEFAULTS.zoom).toBe(100);
    expect(APPEARANCE_PREFS_DEFAULTS.chatWidth).toBe(APPEARANCE_DEFAULTS.chatWidth);
    expect(APPEARANCE_PREFS_DEFAULTS.motion).toBe(APPEARANCE_DEFAULTS.motion);
    expect(APPEARANCE_PREFS_DEFAULTS.contrast).toBe(APPEARANCE_DEFAULTS.contrast);
    expect(APPEARANCE_PREFS_DEFAULTS.codeFont).toBe(APPEARANCE_DEFAULTS.codeFont);
    expect(APPEARANCE_PREFS_DEFAULTS.codeFontSize).toBe(APPEARANCE_DEFAULTS.codeFontSize);
  });
});

describe('stepZoom', () => {
  it('walks the preset list in both directions', () => {
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(110, 1)).toBe(125);
    expect(stepZoom(125, 1)).toBe(150);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(90, -1)).toBe(80);
  });

  it('clamps at both ends', () => {
    expect(stepZoom(150, 1)).toBe(150);
    expect(stepZoom(80, -1)).toBe(80);
  });

  it('recovers from a value outside the presets', () => {
    expect(stepZoom(105 as AppearancePrefs['zoom'], 1)).toBe(APPEARANCE_DEFAULTS.zoom);
  });
});

describe('appearanceCssVariables', () => {
  it('writes the selected stacks and the code size', () => {
    const css = appearanceCssVariables(prefs({ uiFont: 'serif', codeFont: 'consolas', codeFontSize: 15 }));
    expect(css).toContain(`--f-ui:${UI_FONT_STACKS.serif};`);
    expect(css).toContain(`--f-response:${UI_FONT_STACKS.default};`);
    expect(css).toContain(`--f-code:${CODE_FONT_STACKS.consolas};`);
    expect(css).toContain('--code-size:15px;');
  });

  it('uses the default stacks out of the box', () => {
    const css = appearanceCssVariables(APPEARANCE_PREFS_DEFAULTS);
    expect(css).toContain(`--f-ui:${UI_FONT_STACKS.default};`);
    expect(css).toContain(`--f-code:${CODE_FONT_STACKS.default};`);
    expect(css).toContain('--code-size:13px;');
  });
});

describe('applyAppearance', () => {
  it('writes palette and font variables plus the motion/contrast attributes', () => {
    applyAppearance('light', prefs({ motion: 'reduced', contrast: 'normal' }));
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--bg')).toBe(LIGHT_PALETTE.bg);
    expect(style.getPropertyValue('--f-ui')).toBe(UI_FONT_STACKS.default);
    expect(document.documentElement.dataset['motion']).toBe('reduced');
    expect(document.documentElement.dataset['contrast']).toBe('normal');
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(document.body.classList.contains('t-light')).toBe(true);
    expect(document.body.classList.contains('t-dark')).toBe(false);
  });

  it('applies the enhanced-contrast overrides only when requested', () => {
    applyAppearance('light', prefs({ contrast: 'high' }));
    expect(document.documentElement.style.getPropertyValue('--ink2')).toBe(
      HIGH_CONTRAST_OVERRIDES.light.ink2,
    );
    expect(document.documentElement.dataset['contrast']).toBe('high');
    applyAppearance('light', prefs({ contrast: 'normal' }));
    expect(document.documentElement.style.getPropertyValue('--ink2')).toBe(LIGHT_PALETTE.ink2);
  });

  it('resolves the auto theme against the live system preference', () => {
    // jsdom lacks matchMedia; theme.ts falls back to light. Stub it to drive
    // both resolutions deterministically.
    const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const stub = (matches: boolean): void => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: query === '(prefers-color-scheme: dark)' ? matches : false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      });
    };
    try {
      stub(true);
      applyAppearance('auto', APPEARANCE_PREFS_DEFAULTS);
      expect(document.documentElement.dataset['theme']).toBe('dark');
      stub(false);
      applyAppearance('auto', APPEARANCE_PREFS_DEFAULTS);
      expect(document.documentElement.dataset['theme']).toBe('light');
    } finally {
      if (original !== undefined) {
        Object.defineProperty(window, 'matchMedia', original);
      } else {
        Reflect.deleteProperty(window, 'matchMedia');
      }
    }
  });

  it('notifies the window chrome and never throws when casWindow is absent', () => {
    const setTheme = vi.fn(() => Promise.resolve());
    const setZoom = vi.fn(() => Promise.resolve());
    const restore = withCasWindow({ setTheme, setZoom });
    try {
      applyAppearance('dark', APPEARANCE_PREFS_DEFAULTS);
      expect(setTheme).toHaveBeenCalledWith('dark');
    } finally {
      restore();
    }
    expect(() => applyAppearance('light', APPEARANCE_PREFS_DEFAULTS)).not.toThrow();
  });
});
