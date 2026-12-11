import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { Home } from './Home';

function renderHome(
  mode: 'chat' | 'work' | 'code',
  extra: { noUsableModels?: boolean; onOpenProviders?: () => void } = {},
) {
  return render(
    <I18nextProvider i18n={i18n}>
      <Home
        mode={mode}
        noUsableModels={extra.noUsableModels ?? false}
        {...(extra.onOpenProviders === undefined ? {} : { onOpenProviders: extra.onOpenProviders })}
      />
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

  it('shows the honest agents note only in Work mode', () => {
    renderHome('work');
    expect(screen.getByTestId('home-work-note').textContent).toContain(
      'Los agentes y los equipos llegan en una etapa posterior.',
    );

    cleanup();
    renderHome('chat');
    expect(screen.queryByTestId('home-work-note')).toBeNull();

    cleanup();
    renderHome('code');
    expect(screen.queryByTestId('home-work-note')).toBeNull();
  });

  it('shows the honest repository pill only in Code mode', () => {
    renderHome('code');
    const row = screen.getByTestId('home-code-repos');
    expect(row.textContent).toContain('Sin repositorio conectado');
    expect(row.querySelector('button')?.hasAttribute('disabled')).toBe(true);

    cleanup();
    renderHome('chat');
    expect(screen.queryByTestId('home-code-repos')).toBeNull();

    cleanup();
    renderHome('work');
    expect(screen.queryByTestId('home-code-repos')).toBeNull();
  });

  it('shows the §3.7 no-usable-models note with its providers action', () => {
    const onOpenProviders = vi.fn();
    renderHome('chat', { noUsableModels: true, onOpenProviders });
    expect(screen.getByTestId('home-no-models').textContent).toContain(
      'No hay modelos disponibles. Agrega o reconecta un proveedor para empezar a conversar.',
    );
    fireEvent.click(screen.getByTestId('home-open-providers'));
    expect(onOpenProviders).toHaveBeenCalledTimes(1);

    cleanup();
    renderHome('chat');
    expect(screen.queryByTestId('home-no-models')).toBeNull();
  });
});
