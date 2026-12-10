import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { Route } from '../routes';
import type { SidebarState } from '../sidebarState';
import { Sidebar } from './Sidebar';

function renderSidebar(
  overrides: {
    route?: Route;
    mode?: 'chat' | 'work' | 'code';
    state?: SidebarState;
    onModeChange?: (mode: 'chat' | 'work' | 'code') => void;
    onToggleCollapsed?: () => void;
    onNavigate?: (route: Route) => void;
    onOpenSettings?: () => void;
  } = {},
) {
  const onModeChange = overrides.onModeChange ?? vi.fn();
  const onToggleCollapsed = overrides.onToggleCollapsed ?? vi.fn();
  const onNavigate = overrides.onNavigate ?? vi.fn();
  const onOpenSettings = overrides.onOpenSettings ?? vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <Sidebar
        route={overrides.route ?? 'inicio'}
        mode={overrides.mode ?? 'chat'}
        onModeChange={onModeChange}
        state={overrides.state ?? 'open'}
        onToggleCollapsed={onToggleCollapsed}
        onNavigate={onNavigate}
        onOpenSettings={onOpenSettings}
      />
    </I18nextProvider>,
  );
  return { ...result, onModeChange, onToggleCollapsed, onNavigate, onOpenSettings };
}

function disabled(testId: string): boolean {
  return screen.getByTestId(testId).hasAttribute('disabled');
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Sidebar', () => {
  it('renders the visible navigation and the R0-disabled actions', () => {
    renderSidebar();
    expect(disabled('nav-create')).toBe(true);
    expect(disabled('nav-search')).toBe(true);
    expect(screen.getByTestId('nav-projects').textContent).toContain('Proyectos');
    expect(screen.getByTestId('nav-artifacts').textContent).toContain('Artefactos');
    expect(screen.getByTestId('nav-agents').textContent).toContain('Agentes');
    expect(screen.getByTestId('nav-tasks').textContent).toContain('Tareas programadas');
  });

  it('marks the current route with aria-current', () => {
    renderSidebar({ route: 'agents' });
    expect(screen.getByTestId('nav-agents').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('nav-projects').hasAttribute('aria-current')).toBe(false);
  });

  it('toggles the collapsed state through the top-row control', () => {
    const { onToggleCollapsed } = renderSidebar();
    const toggle = screen.getByTestId('sb-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
  });

  it('hosts the compact mode selector on the top row with accessible names', () => {
    const { onModeChange } = renderSidebar();
    const seg = screen.getByTestId('mode-seg');
    expect(seg.getAttribute('aria-label')).toBe('Modo');
    expect(seg.textContent).toBe('');
    expect(screen.getByTestId('mode-chat').getAttribute('aria-label')).toBe('Chat');
    expect(screen.getByTestId('mode-work').getAttribute('aria-label')).toBe('Work');
    expect(screen.getByTestId('mode-code').getAttribute('aria-label')).toBe('Code');
    expect(screen.getByTestId('mode-chat').getAttribute('title')).toBe('Chat');
    expect(screen.getByTestId('mode-chat').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('mode-work'));
    expect(onModeChange).toHaveBeenCalledWith('work');
  });

  it('renders the rail variant with only the fold control and no mode selector', () => {
    const { container } = renderSidebar({ state: 'rail' });
    expect(container.querySelector('.sb')?.classList.contains('col')).toBe(true);
    expect(screen.queryByTestId('mode-seg')).toBeNull();
    const toggle = screen.getByTestId('sb-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Mostrar navegación');
  });

  it('marks the hidden variant as inert for narrow windows', () => {
    const { container } = renderSidebar({ state: 'hidden' });
    const nav = container.querySelector('.sb');
    expect(nav?.classList.contains('hid')).toBe(true);
    expect(nav?.hasAttribute('inert')).toBe(true);
    expect(nav?.getAttribute('data-state')).toBe('hidden');
  });

  it('marks the overlay variant for narrow windows', () => {
    const { container } = renderSidebar({ state: 'over' });
    expect(container.querySelector('.sb')?.classList.contains('over')).toBe(true);
    expect(screen.getByTestId('mode-seg')).toBeTruthy();
    expect(screen.getByTestId('sb-toggle').getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the More section and navigates from it', () => {
    const { onNavigate } = renderSidebar();
    fireEvent.click(screen.getByTestId('nav-more'));
    fireEvent.click(screen.getByTestId('nav-engines'));
    expect(onNavigate).toHaveBeenCalledWith('engines');
    expect(screen.getByTestId('nav-more').getAttribute('aria-expanded')).toBe('false');
  });

  it('pins the current More section below the More button', () => {
    renderSidebar({ route: 'memory' });
    expect(screen.getByTestId('nav-more').getAttribute('aria-expanded')).toBe('false');
    const pinned = screen.getAllByTestId('nav-memory');
    expect(pinned.length).toBe(1);
    expect(pinned[0]?.getAttribute('aria-current')).toBe('page');
  });

  it('opens the settings modal from the profile footer (R0-UX.3)', () => {
    const { onNavigate, onOpenSettings } = renderSidebar();
    const button = screen.getByTestId('nav-settings');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(button);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('announces the empty projects list honestly', () => {
    renderSidebar();
    expect(screen.getByText('Todavía no hay conversaciones.')).toBeTruthy();
  });
});
