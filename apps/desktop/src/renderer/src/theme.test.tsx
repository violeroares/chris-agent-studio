import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, resolveEffectiveTheme, systemPrefersDark, watchSystemTheme } from './theme';

interface CasWindowLike {
  setTheme(preference: 'light' | 'dark' | 'auto'): Promise<void>;
}

function withCasWindow(setTheme: CasWindowLike['setTheme']): () => void {
  const previous = window.casWindow;
  Object.defineProperty(window, 'casWindow', {
    configurable: true,
    value: { setTheme },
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

afterEach(() => {
  document.body.className = '';
  document.documentElement.style.cssText = '';
  delete (document.documentElement as HTMLElement).dataset['theme'];
});

describe('resolveEffectiveTheme', () => {
  it('maps explicit preferences directly', () => {
    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
  });

  it('resolves auto against the system preference', () => {
    expect(resolveEffectiveTheme('auto', true)).toBe('dark');
    expect(resolveEffectiveTheme('auto', false)).toBe('light');
  });
});

describe('applyTheme', () => {
  it('applies light palette variables and the t-light class', () => {
    applyTheme('light');
    expect(document.body.classList.contains('t-light')).toBe(true);
    expect(document.body.classList.contains('t-dark')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#FAF9F6');
    expect(document.documentElement.dataset['theme']).toBe('light');
  });

  it('applies dark palette variables and the t-dark class', () => {
    applyTheme('dark');
    expect(document.body.classList.contains('t-dark')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#20211F');
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });

  it('notifies the window chrome and never throws when casWindow is absent', () => {
    const setTheme = vi.fn(() => Promise.resolve());
    const restore = withCasWindow(setTheme);
    try {
      applyTheme('dark');
      expect(setTheme).toHaveBeenCalledWith('dark');
    } finally {
      restore();
    }
    expect(() => applyTheme('light')).not.toThrow();
  });
});

describe('systemPrefersDark / watchSystemTheme', () => {
  it('reports the system preference without throwing', () => {
    expect(typeof systemPrefersDark()).toBe('boolean');
  });

  it('returns an unsubscribe function even where matchMedia lacks listeners', () => {
    const unsubscribe = watchSystemTheme(() => undefined);
    expect(typeof unsubscribe).toBe('function');
    expect(() => unsubscribe()).not.toThrow();
  });
});
