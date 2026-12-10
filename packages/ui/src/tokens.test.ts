import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_DEFAULTS,
  CHAT_WIDTHS,
  CODE_FONT_STACKS,
  DARK_PALETTE,
  HIGH_CONTRAST_OVERRIDES,
  LAYOUT,
  LIGHT_PALETTE,
  paletteWithContrast,
  themeCssVariables,
  UI_FONT_STACKS,
} from './tokens';

describe('design tokens (approved V2 prototype)', () => {
  it('matches the light palette anchors', () => {
    expect(LIGHT_PALETTE.bg).toBe('#FAF9F6');
    expect(LIGHT_PALETTE.acc).toBe('#537B64');
    expect(LIGHT_PALETTE.ink).toBe('#242522');
    expect(LIGHT_PALETTE.colorScheme).toBe('light');
  });

  it('matches the dark palette anchors', () => {
    expect(DARK_PALETTE.bg).toBe('#20211F');
    expect(DARK_PALETTE.acc).toBe('#A0B49C');
    expect(DARK_PALETTE.ink).toBe('#EAE8E2');
    expect(DARK_PALETTE.colorScheme).toBe('dark');
  });

  it('carries the approved small-secondary token (DESIGN-SYSTEM.md §1, V2)', () => {
    expect(LIGHT_PALETTE.ink2s).toBe('#6C6E65');
    expect(DARK_PALETTE.ink2s).toBe('#A5A59D');
    expect(themeCssVariables(LIGHT_PALETTE)).toContain('--ink2s:#6C6E65;');
  });

  it('keeps the approved layout metrics', () => {
    expect(LAYOUT.headerHeight).toBe(46);
    expect(LAYOUT.iconSize).toBe(20);
    expect(LAYOUT.sidebarWidth).toBe(264);
    expect(LAYOUT.sidebarRailWidth).toBe(56);
    expect(LAYOUT.sidebarMinMain).toBe(680);
    expect(LAYOUT.sidebarHysteresis).toBe(48);
  });

  it('serializes a palette to CSS declarations (custom properties + color-scheme descriptor)', () => {
    const css = themeCssVariables(LIGHT_PALETTE);
    expect(css).toContain('--bg:#FAF9F6;');
    expect(css).toContain('--acc-soft:rgba(83,123,100,.11);');
    expect(css).toContain('color-scheme:light;');
    expect(css).not.toContain('colorScheme');
  });
});

describe('R0-UX.2 appearance tokens', () => {
  it('exposes system-only font stacks for every protocol option id', () => {
    expect(Object.keys(UI_FONT_STACKS).sort()).toEqual(['default', 'serif', 'system']);
    expect(Object.keys(CODE_FONT_STACKS).sort()).toEqual(['consolas', 'default', 'system']);
    expect(UI_FONT_STACKS.default).toContain('Segoe UI');
    expect(UI_FONT_STACKS.serif).toContain('Sitka');
    expect(CODE_FONT_STACKS.default).toContain('Cascadia Code');
    expect(CODE_FONT_STACKS.consolas.startsWith('Consolas')).toBe(true);
    expect(UI_FONT_STACKS.default.endsWith('sans-serif')).toBe(true);
    expect(UI_FONT_STACKS.system.endsWith('sans-serif')).toBe(true);
    expect(UI_FONT_STACKS.serif.endsWith('serif')).toBe(true);
    for (const stack of Object.values(CODE_FONT_STACKS)) {
      expect(stack.endsWith('monospace')).toBe(true);
    }
  });

  it('keeps the conversation width contract (normal = 780 px per DESIGN-SYSTEM.md §1)', () => {
    expect(CHAT_WIDTHS.narrow).toBeLessThan(CHAT_WIDTHS.normal);
    expect(CHAT_WIDTHS.normal).toBe(780);
    expect(CHAT_WIDTHS.wide).toBeGreaterThan(CHAT_WIDTHS.normal);
  });

  it('leaves the base palettes untouched when contrast is not high', () => {
    expect(paletteWithContrast(LIGHT_PALETTE, 'normal')).toBe(LIGHT_PALETTE);
    expect(paletteWithContrast(DARK_PALETTE, 'system')).toBe(DARK_PALETTE);
  });

  it('strengthens secondary text, separators and interaction washes only in high contrast', () => {
    const light = paletteWithContrast(LIGHT_PALETTE, 'high');
    expect(light.ink2).toBe(HIGH_CONTRAST_OVERRIDES.light.ink2);
    expect(light.line).toBe(HIGH_CONTRAST_OVERRIDES.light.line);
    expect(light.bg).toBe(LIGHT_PALETTE.bg);
    expect(light.acc).toBe(LIGHT_PALETTE.acc);
    expect(light.ink).toBe(LIGHT_PALETTE.ink);
    const dark = paletteWithContrast(DARK_PALETTE, 'high');
    expect(dark.ink2s).toBe(HIGH_CONTRAST_OVERRIDES.dark.ink2s);
    expect(dark.side).toBe(DARK_PALETTE.side);
  });

  it('documents the default of every persisted appearance preference', () => {
    expect(APPEARANCE_DEFAULTS.uiFont).toBe('default');
    expect(APPEARANCE_DEFAULTS.responseFont).toBe('default');
    expect(APPEARANCE_DEFAULTS.zoom).toBe(100);
    expect(APPEARANCE_DEFAULTS.chatWidth).toBe('normal');
    expect(APPEARANCE_DEFAULTS.motion).toBe('system');
    expect(APPEARANCE_DEFAULTS.contrast).toBe('system');
    expect(APPEARANCE_DEFAULTS.codeFont).toBe('default');
    expect(APPEARANCE_DEFAULTS.codeFontSize).toBe(13);
    expect(APPEARANCE_DEFAULTS.sidebarWidth).toBe(LAYOUT.sidebarWidth);
    expect(APPEARANCE_DEFAULTS.sidebarCollapsed).toBe(false);
  });
});
