import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { Home } from './Home';

function renderHome(
  mode: 'chat' | 'code',
  extra: {
    noUsableModels?: boolean;
    onOpenProviders?: () => void;
    onSuggest?: (message: string) => void;
    agentRole?: string;
  } = {},
) {
  return render(
    <I18nextProvider i18n={i18n}>
      <Home
        mode={mode}
        noUsableModels={extra.noUsableModels ?? false}
        {...(extra.onOpenProviders === undefined ? {} : { onOpenProviders: extra.onOpenProviders })}
        {...(extra.onSuggest === undefined ? {} : { onSuggest: extra.onSuggest })}
        {...(extra.agentRole === undefined ? {} : { agentRole: extra.agentRole })}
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
    expect(document.querySelector('h1')?.textContent).toBe('Buenos días');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 15, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas tardes');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 22, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas noches');

    cleanup();
    vi.setSystemTime(new Date(2026, 0, 5, 3, 0));
    renderHome('chat');
    expect(document.querySelector('h1')?.textContent).toBe('Buenas noches');
  });

  it('shows the subtitle of the active mode and the tagline', () => {
    // E1: two modes only — Chat (general conversations) and Code.
    renderHome('chat');
    expect(screen.getByText('¿En qué pensamos hoy?')).toBeTruthy();
    expect(screen.getByText('Tus agentes. Tu espacio de trabajo. Tus reglas.')).toBeTruthy();

    cleanup();
    renderHome('code');
    expect(screen.getByText('¿Qué construimos hoy?')).toBeTruthy();
  });

  it('follows the app language in the tagline', async () => {
    // The tagline is not hard-coded English: switching the language changes
    // it in place (the app re-runs initI18n; no restart involved).
    cleanup();
    await i18n.changeLanguage('en');
    renderHome('chat');
    expect(screen.getByText('Your agents. Your workspace. Your rules.')).toBeTruthy();

    cleanup();
    await i18n.changeLanguage('es');
  });

  it('renders the approved logo', () => {
    const { container } = renderHome('chat');
    const logo = container.querySelector('svg.logo-big path');
    expect(logo?.getAttribute('d')).toBe('M88 29 C66 9 27 24 23 57 C18 91 54 111 85 92');
  });

  it('shows the honest repository pill only in Code mode', () => {
    renderHome('code');
    const row = screen.getByTestId('home-code-repos');
    expect(row.textContent).toContain('Sin repositorio conectado');
    expect(row.querySelector('button')?.hasAttribute('disabled')).toBe(true);

    cleanup();
    renderHome('chat');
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

  it('offers development suggestions for a development agent role', () => {
    renderHome('chat', { onSuggest: vi.fn(), agentRole: 'Desarrollador de software' });
    const suggestions = screen.getByTestId('home-suggestions');
    const texts = [...suggestions.querySelectorAll('button')].map((button) => button.textContent);
    expect(texts).toEqual(['Implementar una funcionalidad', 'Corregir un error', 'Revisar el código', 'Crear pruebas']);
  });

  it('keeps the general suggestions for any other role or none', () => {
    renderHome('chat', { onSuggest: vi.fn() });
    expect([...screen.getByTestId('home-suggestions').querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      'Resumir un documento',
      'Preparar una reunión',
      'Explicar un concepto',
      'Redactar un correo',
    ]);

    cleanup();
    renderHome('chat', { onSuggest: vi.fn(), agentRole: 'Analista' });
    expect([...screen.getByTestId('home-suggestions').querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      'Resumir un documento',
      'Preparar una reunión',
      'Explicar un concepto',
      'Redactar un correo',
    ]);
  });

  it('updates the suggestions when the agent role changes, without remounting', () => {
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <Home mode="chat" onSuggest={vi.fn()} agentRole="Analista" />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('home-suggestions').textContent).toContain('Resumir un documento');
    rerender(
      <I18nextProvider i18n={i18n}>
        <Home mode="chat" onSuggest={vi.fn()} agentRole="Desarrolladora" />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('home-suggestions').textContent).toContain('Implementar una funcionalidad');
    expect(screen.queryByText('Resumir un documento')).toBeNull();
  });

  it('sends the translated suggestion text when picked', () => {
    const onSuggest = vi.fn();
    renderHome('chat', { onSuggest, agentRole: 'Software Engineer' });
    fireEvent.click(screen.getByText('Crear pruebas'));
    expect(onSuggest).toHaveBeenCalledWith('Crear pruebas');
  });

  it('leaves the Code suggestions and their disabled state untouched', () => {
    const onSuggest = vi.fn();
    renderHome('code', { onSuggest, agentRole: 'Desarrollador' });
    const codeButtons = [...screen.getByTestId('home-suggestions').querySelectorAll('button')];
    expect(codeButtons.map((button) => button.textContent)).toEqual([
      'Revisar cambios pendientes',
      'Escribir pruebas para un módulo',
      'Encontrar la causa de un error',
      'Levantar servidores de desarrollo',
    ]);
    // Code suggestions stay honest placeholders until the sessions land.
    expect(codeButtons.every((button) => button.hasAttribute('disabled'))).toBe(true);
    fireEvent.click(codeButtons[0]!);
    expect(onSuggest).not.toHaveBeenCalled();
  });
});
