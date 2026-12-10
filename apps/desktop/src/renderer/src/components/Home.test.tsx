import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { Home } from './Home';

function renderHome(mode: 'chat' | 'work' | 'code') {
  return render(
    <I18nextProvider i18n={i18n}>
      <Home mode={mode} />
    </I18nextProvider>,
  );
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Home', () => {
  it('greets by hour of day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 8, 30));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenos días, Chris');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 15, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas tardes, Chris');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 22, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas noches, Chris');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 3, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas noches, Chris');
  });

  it('shows the subtitle of the active mode and the tagline', () => {
    renderHome('work');
    expect(screen.getByText('¿Qué trabajo dejamos en marcha?')).toBeTruthy();
    expect(screen.getByText('Your agents. Your workspace. Your rules.')).toBeTruthy();

    cleanup();
    renderHome('code');
    expect(screen.getByText('¿Qué construimos hoy?')).toBeTruthy();
  });

  it('renders the approved logo', () => {
    const { container } = renderHome('chat');
    const logo = container.querySelector('svg.logo-big path');
    expect(logo?.getAttribute('d')).toBe('M88 29 C66 9 27 24 23 57 C18 91 54 111 85 92');
  });
});
