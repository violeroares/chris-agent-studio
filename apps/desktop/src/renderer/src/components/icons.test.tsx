import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { MODES, NAV_MAIN, NAV_MORE } from '../routes';
import { SETTINGS_CATEGORIES } from '../settingsCategories';
import { ILLUSTRATION_MARKUP, type IllustrationName } from './illustrations.generated';
import { ICON_ALIASES, ICON_NAMES, ICON_PATHS, type IconName } from './icons.generated';
import { Icon, isIconName, resolveIconMarkup, unknownIconMessage } from './icons';
import { Illustration, resolveIllustrationMarkup } from './Illustrations';
import { PlaceholderPage } from './PlaceholderPage';
import type { Route } from '../routes';

/**
 * Icon System 1.0.0 integration tests (HANDOFF-ICON-SYSTEM.md §4-§7):
 * registry usage in the app, section semantics, the no-silent-fallback rule
 * (unknown names throw in development/tests; production renders an empty svg
 * marked data-icon-missing, never another icon) and the PlaceholderPage
 * illustrations.
 */

const NAMES = ICON_NAMES as readonly string[];
const ALIAS_KEYS = Object.keys(ICON_ALIASES) as string[];

/**
 * jsdom serializes XML self-closing tags (`<path/>`) as `<path></path>` in
 * innerHTML; comparing both sides through the same DOM serializer (in SVG
 * parsing context) keeps the parity check about content, not syntax.
 */
function serializeViaDom(markup: string): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.innerHTML = markup;
  return svg.innerHTML;
}

const PLACEHOLDER_ILLUSTRATIONS: readonly [Route, IllustrationName][] = [
  ['projects', 'projects'],
  ['artifacts', 'artifacts'],
  ['agents', 'agents'],
  ['tasks', 'tasks'],
  ['plugins', 'plugins'],
  ['skills', 'skills'],
  ['engines', 'engines'],
  ['memory', 'memory'],
];

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('icon registry usage in the app (§5.3)', () => {
  it('uses valid, non-alias icon names in every navigation registry', () => {
    const entries = [...NAV_MAIN, ...NAV_MORE, ...MODES, ...SETTINGS_CATEGORIES];
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(NAMES).toContain(entry.icon);
      expect(ALIAS_KEYS).not.toContain(entry.icon);
    }
  });

  it('keeps the theme option icons valid', () => {
    for (const icon of ['sun', 'moon', 'monitor']) {
      expect(NAMES).toContain(icon);
    }
  });
});

describe('section semantics (§5.4)', () => {
  it('maps each section to its official Icon System 1.0.0 icon', () => {
    expect(NAV_MAIN.find((item) => item.route === 'tasks')?.icon).toBe('tasks');
    expect(NAV_MORE.find((item) => item.route === 'plugins')?.icon).toBe('plugins');
    expect(NAV_MORE.find((item) => item.route === 'engines')?.icon).toBe('chip');
    expect(NAV_MORE.find((item) => item.route === 'memory')?.icon).toBe('brain');
    expect(MODES.find((item) => item.value === 'chat')?.icon).toBe('modeChat');
    expect(MODES.find((item) => item.value === 'code')?.icon).toBe('modeCode');
    // E1: exactly two modes; Work is no longer a selector entry.
    expect(MODES.map((item) => item.value)).toEqual(['chat', 'code']);
  });
});

describe('unknown names: no silent fallback (§4)', () => {
  it('accepts valid names and rejects unknown or alias ones', () => {
    expect(isIconName('plus')).toBe(true);
    expect(isIconName('nope')).toBe(false);
    expect(isIconName('memory')).toBe(false);
    expect(isIconName('inbox')).toBe(false);
  });

  it('throws in development/test mode for unknown names', () => {
    expect(() => resolveIconMarkup('nope', true)).toThrow('Unknown icon "nope" (Icon System 1.0.0)');
  });

  it('throws for obsolete aliases with the replacement in the message', () => {
    expect(() => resolveIconMarkup('memory', true)).toThrow('use "ram"');
    expect(() => resolveIconMarkup('puzzle', true)).toThrow('use "plugins"');
    expect(() => resolveIconMarkup('work', true)).toThrow('use "modeWork"');
    expect(unknownIconMessage('memory')).toContain('Unknown icon "memory" (use "ram")');
  });

  it('renders nothing recognizable in production (never the info icon)', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const resolved = resolveIconMarkup('nope', false);
    expect(resolved.missing).toBe(true);
    expect(resolved.markup).toBe('');
    expect(resolved.markup).not.toBe(ICON_PATHS.info);
    expect(consoleError).toHaveBeenCalledWith('Unknown icon "nope" (Icon System 1.0.0)');
  });

  it('the Icon component throws for unknown names under test', () => {
    expect(() => render(<Icon name={'nope' as IconName} />)).toThrow(/Unknown icon "nope"/);
  });
});

describe('Icon component rendering', () => {
  it('renders the generated markup with the approved svg attributes', () => {
    const { container } = render(<Icon name="plus" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('class')).toBe('ic');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.innerHTML).toBe(serializeViaDom(ICON_PATHS.plus));
    expect(svg?.hasAttribute('data-icon-missing')).toBe(false);
  });

  it('applies the size class', () => {
    const { container } = render(<Icon name="plus" size="sm" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toBe('ic sm');
  });
});

describe('Illustration component (§7)', () => {
  it('renders the generated 96x96 markup with rounded caps and theme tokens', () => {
    const { container } = render(<Illustration name="projects" />);
    const svg = container.querySelector('svg.ill');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 96 96');
    expect(svg?.getAttribute('fill')).toBe('none');
    expect(svg?.getAttribute('stroke-linecap')).toBe('round');
    expect(svg?.getAttribute('stroke-linejoin')).toBe('round');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.innerHTML).toBe(serializeViaDom(ILLUSTRATION_MARKUP.projects));
  });

  it('throws for unknown names in development/test mode', () => {
    expect(() => resolveIllustrationMarkup('nope', true)).toThrow(
      'Unknown illustration "nope" (Icon System 1.0.0)',
    );
    expect(() => render(<Illustration name={'nope' as IllustrationName} />)).toThrow(
      /Unknown illustration "nope"/,
    );
  });

  it('never substitutes another illustration in production', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const resolved = resolveIllustrationMarkup('nope', false);
    expect(resolved.missing).toBe(true);
    expect(resolved.markup).toBe('');
    expect(consoleError).toHaveBeenCalled();
  });

  it('PlaceholderPage renders the official illustration of each section', () => {
    for (const [route, illustration] of PLACEHOLDER_ILLUSTRATIONS) {
      const { container, unmount } = render(
        <I18nextProvider i18n={i18n}>
          <PlaceholderPage route={route} />
        </I18nextProvider>,
      );
      expect(container.querySelector('svg.ill')?.innerHTML).toBe(
        serializeViaDom(ILLUSTRATION_MARKUP[illustration]),
      );
      unmount();
    }
  });
});
